using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Domain.Repositories;
using MediatR;

namespace ClinicManagement.Application.Features.Patients.Commands;

/// <summary>
/// Moves « Ancien logiciel » lines from one patient to another of the same cabinet — the history half of
/// « Séparer » (<c>features/legacy-import-missing-check</c>): the import merged two people with the same name and
/// no birth date onto one patient, so the second person's lines sit on the first one's file.
///
/// <para>⚠️ All or nothing, and safe to send again: a line already on the target is counted as done, so a retry after
/// a lost answer moves nothing twice; a line on any third patient (or unknown) refuses the whole request. The text of
/// a line is never changed — the old software's record is corrected for WHOSE it is, never for what it said.</para>
/// </summary>
public class MovePatientLegacyHistoryCommand : IRequest<Result<int>>
{
    public const int MaxEntriesPerCall = 500;

    /// <summary>The patient holding the lines now (from the route).</summary>
    public Guid PatientId { get; set; }
    public Guid ToPatientId { get; set; }
    public List<Guid> EntryIds { get; set; } = new();
}

public static class LegacyHistoryMoveRefusals
{
    public const string SamePatientCode = "legacy-history-move-same-patient";
    public const string TargetArchivedCode = "legacy-history-move-target-archived";
    public const string ForeignLinesCode = "legacy-history-move-foreign-lines";

    public static string SamePatient() => "Ces lignes sont déjà dans le dossier de ce patient.";

    public static string TargetArchived() => "Ce patient est archivé : réactivez-le avant d'y ranger son historique.";

    public static string ForeignLines() => "Certaines lignes n'appartiennent pas à ce patient : rien n'a été déplacé.";
}

public class MovePatientLegacyHistoryCommandHandler : IRequestHandler<MovePatientLegacyHistoryCommand, Result<int>>
{
    private readonly IPatientRepository _patients;
    private readonly IPatientLegacyHistoryRepository _history;
    private readonly ICurrentClinicResolver _clinicResolver;
    private readonly IUnitOfWork _unitOfWork;

    public MovePatientLegacyHistoryCommandHandler(
        IPatientRepository patients,
        IPatientLegacyHistoryRepository history,
        ICurrentClinicResolver clinicResolver,
        IUnitOfWork unitOfWork)
    {
        _patients = patients;
        _history = history;
        _clinicResolver = clinicResolver;
        _unitOfWork = unitOfWork;
    }

    public async Task<Result<int>> Handle(MovePatientLegacyHistoryCommand request, CancellationToken cancellationToken)
    {
        try
        {
            var ids = request.EntryIds.Distinct().ToList();
            if (ids.Count == 0)
            {
                return Result<int>.Failure("Aucune ligne à déplacer.");
            }
            if (ids.Count > MovePatientLegacyHistoryCommand.MaxEntriesPerCall)
            {
                return Result<int>.Failure(
                    $"Trop de lignes en un envoi ({ids.Count}, maximum {MovePatientLegacyHistoryCommand.MaxEntriesPerCall}).");
            }
            if (request.ToPatientId == request.PatientId)
            {
                return Result<int>.Failure(LegacyHistoryMoveRefusals.SamePatient(), LegacyHistoryMoveRefusals.SamePatientCode);
            }

            var clinic = await _clinicResolver.GetClinicIdAsync(cancellationToken);
            if (clinic.IsFailure)
            {
                return Result<int>.Failure(clinic.Error ?? "Unable to resolve current clinic");
            }

            var from = await _patients.GetByIdAsync(request.PatientId, cancellationToken);
            var to = await _patients.GetByIdAsync(request.ToPatientId, cancellationToken);
            if (from == null || from.ClinicId != clinic.Value || to == null || to.ClinicId != clinic.Value)
            {
                return Result<int>.Failure("Patient introuvable.");
            }
            if (to.IsArchived)
            {
                return Result<int>.Failure(
                    LegacyHistoryMoveRefusals.TargetArchived(), LegacyHistoryMoveRefusals.TargetArchivedCode);
            }

            var entries = await _history.GetTrackedByIdsAsync(ids, cancellationToken);
            // Every id must be found, on one of the two patients, in this cabinet: anything else refuses the whole move.
            if (entries.Count != ids.Count
                || entries.Any(e => e.ClinicId != clinic.Value || (e.PatientId != from.Id && e.PatientId != to.Id)))
            {
                return Result<int>.Failure(
                    LegacyHistoryMoveRefusals.ForeignLines(), LegacyHistoryMoveRefusals.ForeignLinesCode);
            }

            var toMove = entries.Where(e => e.PatientId == from.Id).ToList();
            if (toMove.Count == 0)
            {
                // A retry of a move whose answer was lost: everything is already where it was asked to go.
                return Result<int>.Success(0);
            }

            // After the target's own lines, in the order they had, so a shared day keeps the old record's order.
            var start = (await _history.GetByPatientAsync(to.Id, cancellationToken)).Count;
            for (var i = 0; i < toMove.Count; i++)
            {
                toMove[i].MoveTo(to.Id, start + i);
            }

            // No write to either patient row: its `xmin` is what an open « Modifier » form holds.
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return Result<int>.Success(toMove.Count);
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            return Result<int>.Failure(ErrorMessages.Generic, ex);
        }
    }
}
