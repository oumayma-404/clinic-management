using MediatR;
using Microsoft.Extensions.Logging;
using ClinicManagement.Application.Common.Files;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using System.Text.RegularExpressions;

namespace ClinicManagement.Application.Features.Documents.Commands;

public class UpdateMedicalDocumentCommand : IRequest<Result<MedicalDocumentDto>>
{
    public Guid Id { get; set; }
    public DateTime DocumentDate { get; set; }
    public string? RecipientDoctorName { get; set; }
    public string? RecipientDoctorSpecialty { get; set; }
    public string ContentJson { get; set; } = string.Empty;
    public Guid? FileId { get; set; }
    public byte[]? PdfFile { get; set; } // PDF file as byte array (optional, for updating the file)

    /// <summary>
    /// The practitioner the document is issued in the name of — see
    /// <see cref="CreateMedicalDocumentCommand.IssuingDoctorId"/>. Omitted (which is what the background
    /// <c>PdfGenerationJob</c> does), the stored document's existing snapshot is preserved, so an edit never
    /// silently re-attributes a document to whoever opened it.
    /// </summary>
    public Guid? IssuingDoctorId { get; set; }
    /// <summary>
    /// The <c>Version</c> the client read. Round-tripped so the save is validated against the copy the user was
    /// editing; <c>0</c> means « not supplied » and skips the check (see <c>IUnitOfWork.SetExpectedVersion</c>).
    /// </summary>
    public uint Version { get; set; }
}

public class UpdateMedicalDocumentCommandHandler : IRequestHandler<UpdateMedicalDocumentCommand, Result<MedicalDocumentDto>>
{
    private readonly IMedicalDocumentRepository _documentRepository;
    private readonly IPatientFolderRepository _folderRepository;
    private readonly IPatientFileRepository _fileRepository;
    private readonly IFileStorage _fileStorage;
    private readonly IClinicContext _clinicContext;
    private readonly IUserRepository _userRepository;
    private readonly IDoctorRepository _doctorRepository;
    private readonly IClinicRepository _clinicRepository;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ILogger<UpdateMedicalDocumentCommandHandler> _logger;

    public UpdateMedicalDocumentCommandHandler(
        IMedicalDocumentRepository documentRepository,
        IPatientFolderRepository folderRepository,
        IPatientFileRepository fileRepository,
        IFileStorage fileStorage,
        IClinicContext clinicContext,
        IUserRepository userRepository,
        IDoctorRepository doctorRepository,
        IClinicRepository clinicRepository,
        IUnitOfWork unitOfWork,
        ILogger<UpdateMedicalDocumentCommandHandler> logger)
    {
        _documentRepository = documentRepository;
        _folderRepository = folderRepository;
        _fileRepository = fileRepository;
        _fileStorage = fileStorage;
        _clinicContext = clinicContext;
        _userRepository = userRepository;
        _doctorRepository = doctorRepository;
        _clinicRepository = clinicRepository;
        _unitOfWork = unitOfWork;
        _logger = logger;
    }

    public async Task<Result<MedicalDocumentDto>> Handle(UpdateMedicalDocumentCommand request, CancellationToken cancellationToken)
    {
        try
        {
            var document = await _documentRepository.GetByIdAsync(request.Id, cancellationToken);
            if (document == null)
            {
                return Result<MedicalDocumentDto>.Failure("Document médical introuvable.");
            }

            // Verify the document's owning patient belongs to the caller's clinic. Skipped when there is
            // no clinic in scope — PdfGenerationJob updates the document from a background scope with no
            // authenticated user (DEV-1, mirrors the global filter's AC-3 rule).
            var userId = _clinicContext.GetUserId();
            User? user = null;
            if (!string.IsNullOrEmpty(userId))
            {
                user = await _userRepository.GetByAuth0SubAsync(userId, cancellationToken);
                if (user == null || document.Patient == null || document.Patient.ClinicId != user.ClinicId)
                {
                    return Result<MedicalDocumentDto>.Failure("Document médical introuvable.");
                }
            }

            // ⚠️ « note d'honoraires » is editable again — it is a printable document, never an Invoice. Its
            // legacy rows, saved before the type was retired, become editable with it. See HonorairesContent.

            // ⚠️ No recipient guard on a lettre de liaison — see the tombstone on the create path. It also
            // refused the background PdfGenerationJob's own re-render of every letter written since the
            // recipient fieldset was withdrawn, so those documents had no PDF and no patient file at all.

            // Mirror the create-path bulletin gate — but only for a genuine user edit. ⚠️ `user == null` is the
            // background PdfGenerationJob feeding a stored document's own ContentJson back through here to
            // re-render it. A bulletin saved before this gate existed may legitimately be missing a régime or a
            // code conventionnel, and refusing it here would make an existing document permanently
            // unre-renderable — the validation would have turned « incomplete » into « unprintable », which is
            // the opposite of the point. The user who opens such a bulletin gets the refusal on their next save.
            if (user != null
                && document.DocumentType.Trim().ToLowerInvariant() == DocumentTypes.BulletinCnam)
            {
                var bulletinProblem = BulletinCnamValidation.Validate(request.ContentJson);
                if (bulletinProblem != null)
                {
                    return Result<MedicalDocumentDto>.Failure(bulletinProblem);
                }
            }

            // Same gate, same `user != null` condition and for the identical reason: the background
            // PdfGenerationJob re-renders a stored document with no caller, and refusing there would make an
            // already-saved arrêt permanently unprintable.
            if (user != null
                && document.DocumentType.Trim().ToLowerInvariant() == DocumentTypes.ArretTravail)
            {
                var arretProblem = ArretTravailValidation.Validate(request.ContentJson);
                if (arretProblem != null)
                {
                    return Result<MedicalDocumentDto>.Failure(arretProblem);
                }
            }

            // FR-2.2 / FR-3.3: re-apply the practitioner/clinic snapshot on a genuine user edit, exactly as
            // the create path does — otherwise the structured editor (which rebuilds ContentJson from its
            // own form fields) would drop the cachet key + cabinet city + ordre on every save. Only when a
            // caller is authenticated: the background PdfGenerationJob runs with no user and feeds the
            // already-snapshotted stored ContentJson back through here, so it must be preserved verbatim
            // (ApplyTo would strip the reserved keys with no caller-doctor to re-add them).
            var contentJson = request.ContentJson;
            Doctor? newIssuer = null;
            if (user != null)
            {
                // Re-apply the practitioner/clinic snapshot (the structured editor rebuilds ContentJson from
                // its own fields and drops the reserved keys). Client-supplied reserved keys are stripped by
                // ApplyTo regardless (only these trusted server values are written).
                //
                // ⚠️ Cabinet de groupe A1: a NAMED practitioner re-issues the document (id, name, spécialité and
                // cachet from that one record); NO name keeps the stored issuer. It used to fall back to the
                // caller's own record, so a dentist reopening a colleague's ordonnance re-stamped it with their
                // cachet under the colleague's printed name.
                var stored = PractitionerRenderSnapshot.ReadFrom(document.ContentJson);
                newIssuer = await DocumentIssuer.ResolveAsync(
                    request.IssuingDoctorId, user.ClinicId, _doctorRepository, cancellationToken);
                var issuerId = newIssuer?.Id ?? document.IssuingDoctorId;
                var resolvedSnapshot = await PractitionerRenderSnapshot.ResolveAsync(
                    issuerId, userId: null, user.ClinicId,
                    _doctorRepository, _clinicRepository, cancellationToken);
                // Another dentist never inherits the previous one's cachet or n° — only the cabinet's values.
                var changesDentist = newIssuer != null && newIssuer.Id != document.IssuingDoctorId;
                var effectiveSnapshot = resolvedSnapshot.OrElse(changesDentist ? stored.WithoutPractitioner() : stored);
                contentJson = effectiveSnapshot.ApplyTo(request.ContentJson);
            }

            Guid? fileId = request.FileId ?? document.FileId;

            // Storage key of the file being replaced, if any. Its blob is deleted only AFTER the whole
            // update is committed, so a failed save never strands the document pointing at a missing blob (FR-C3).
            string? previousStorageKey = null;

            // If PDF file is provided, save it to patient files
            if (request.PdfFile != null && request.PdfFile.Length > 0)
            {
                // US-5: the blob's key is prefixed with its owning clinic, which is the document's patient's —
                // NOT the caller's, because PdfGenerationJob re-renders a stored document with no user at all.
                //
                // ⚠️ Resolved FIRST, before anything is written (review finding 21). It used to sit below the folder
                // block, which runs a SaveChangesAsync of its own — so this refusal left a committed « documents »
                // folder behind it. Its message was wrong on both counts too: the document *was* found (we are 190
                // lines into updating it), and what actually failed is that the clinic-filtered Patient navigation
                // did not materialise under the current tenant scope.
                var owningClinicId = document.Patient?.ClinicId;
                if (owningClinicId is null)
                {
                    return Result<MedicalDocumentDto>.Failure(
                        "Le patient de ce document est introuvable dans votre cabinet.");
                }

                // ALWAYS save PDF files to "documents" folder (not "brouillons")
                // This ensures all PDFs are in the documents folder regardless of draft status
                const string folderName = "documents";

                // Get or create the "documents" folder for this patient
                var folder = await _folderRepository.GetByNameAndPatientIdAsync(folderName, document.PatientId, cancellationToken);

                if (folder == null)
                {
                    folder = new PatientFolder(
                        Guid.NewGuid(),
                        document.PatientId,
                        owningClinicId.Value,
                        folderName);
                    await _folderRepository.AddAsync(folder, cancellationToken);
                    await _unitOfWork.SaveChangesAsync(cancellationToken);
                }

                // Generate filename with collision detection
                var documentTypeName = DocumentFileNaming.GetDocumentTypeName(document.DocumentType);
                var sanitizedPatientName = SanitizeFileName(document.PatientName.ToLowerInvariant());
                var baseFileName = $"{documentTypeName}-{sanitizedPatientName}";
                var fileName = await GenerateUniqueFileName(_fileRepository, folder.Id, baseFileName, "pdf", cancellationToken);

                // Same door onto PatientFile as the create path, so the same validator judges it.
                using var pdfStream = new MemoryStream(request.PdfFile);
                var pdfValidation = await FileUploadValidator.ValidateAsync(
                    FileUploadProfile.MedicalDocumentPdf, fileName, request.PdfFile.Length, pdfStream, cancellationToken);

                if (pdfValidation.IsFailure)
                {
                    return Result<MedicalDocumentDto>.Failure(pdfValidation.Error!);
                }

                var pdf = pdfValidation.Value!;

                // Store the PDF blob first, then persist the record. If the DB save fails we must
                // remove the just-stored blob so no orphan remains (FR-C3).
                var storageKey = await _fileStorage.UploadAsync(
                    pdf.Content, pdf.ContentType, owningClinicId.Value, cancellationToken);

                try
                {
                    // If the document already has a file, remove its record now (committed together with the
                    // new record below). Its blob is deleted only after the whole update commits — deleting it
                    // here would strand the document on a missing blob if a later save fails.
                    if (document.FileId.HasValue)
                    {
                        var oldFile = await _fileRepository.GetByIdAsync(document.FileId.Value, cancellationToken);
                        if (oldFile != null)
                        {
                            previousStorageKey = oldFile.StorageKey;
                            await _fileRepository.DeleteAsync(oldFile, cancellationToken);
                        }
                    }

                    // Create new PatientFile entry
                    var patientFile = new PatientFile(
                        Guid.NewGuid(),
                        document.PatientId,
                        owningClinicId.Value,
                        pdf.FileName,
                        storageKey,
                        pdf.ContentType,
                        pdf.ByteLength,
                        pdf.Entry.Category,
                        folder.Id,
                        $"Document médical: {documentTypeName}");

                    await _fileRepository.AddAsync(patientFile, cancellationToken);
                    await _unitOfWork.SaveChangesAsync(cancellationToken); // Save file immediately
                    fileId = patientFile.Id;
                }
                catch
                {
                    try { await _fileStorage.DeleteAsync(storageKey, cancellationToken); }
                    catch { /* best-effort orphan cleanup: don't mask the original failure */ }
                    throw;
                }
            }

            // Update document
            document.Update(
                request.DocumentDate,
                contentJson,
                request.RecipientDoctorName,
                request.RecipientDoctorSpecialty,
                isDraft: null, // Don't update draft status
                fileId);
            if (newIssuer != null)
            {
                DocumentIssuer.Apply(document, newIssuer);
            }

            // Band B — validated against the copy the USER was editing, not the row this handler just read.
            _unitOfWork.SetExpectedVersion(document, request.Version);

            await _documentRepository.UpdateAsync(document, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);

            // The replacement is now committed and the document points at the new file; drop the old blob.
            // Best-effort: a leaked blob is preferable to deleting one the document might still reference.
            if (previousStorageKey != null)
            {
                try { await _fileStorage.DeleteAsync(previousStorageKey, cancellationToken); }
                catch { /* best-effort cleanup of the replaced file's blob */ }
            }

            var dto = document.ToDto();

            return Result<MedicalDocumentDto>.Success(dto);
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            _logger.LogError(ex, "Error updating medical document {DocumentId}", request.Id);
            return Result<MedicalDocumentDto>.Failure("Erreur lors de la mise à jour du document médical.");
        }
    }

    private static string SanitizeFileName(string fileName)
    {
        // Remove special characters and replace spaces with hyphens
        var sanitized = Regex.Replace(fileName, @"[^a-z0-9\s-]", "");
        sanitized = Regex.Replace(sanitized, @"\s+", "-");
        return sanitized.Trim('-');
    }

    private static async Task<string> GenerateUniqueFileName(
        IPatientFileRepository fileRepository,
        Guid folderId,
        string baseFileName,
        string extension,
        CancellationToken cancellationToken)
    {
        var fileName = $"{baseFileName}.{extension}";
        var filesInFolder = await fileRepository.GetByFolderIdAsync(folderId, cancellationToken);
        var existingFileNames = filesInFolder.Select(f => f.FileName.ToLowerInvariant()).ToHashSet();

        if (!existingFileNames.Contains(fileName.ToLowerInvariant()))
        {
            return fileName;
        }

        // File exists, add number suffix
        int counter = 1;
        string newFileName;
        do
        {
            newFileName = $"{baseFileName}({counter}).{extension}";
            counter++;
        } while (existingFileNames.Contains(newFileName.ToLowerInvariant()));

        return newFileName;
    }
}
