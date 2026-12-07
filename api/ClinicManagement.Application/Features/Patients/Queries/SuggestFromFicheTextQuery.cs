using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Patients.FicheReading;
using ClinicManagement.Domain.Repositories;
using MediatR;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Application.Features.Patients.Queries;

/// <summary>
/// « Remplir la fiche », second reading: the notes the reader could not place are rewritten by this installation's
/// own model, read again by the reader, and held against the doctor's words by <see cref="FicheSuggestionCheck"/>.
/// Answers suggestions only — the model's text never leaves this handler.
///
/// <para>⚠️ The fragments are patient data: never logged, and sent nowhere but this deployment's own worker.</para>
/// <para>Of the fragments of at most <see cref="MaxFragmentLength"/> characters, the first <see cref="MaxFragments"/>
/// are read, and those that could give anything are sent. The browser sends the unread notes as they came, so the
/// bound lives here alone — and before the reader, so a long paste costs ten readings, not one per line; the others
/// get no suggestion and stay in the notes, like every unread word.</para>
/// </summary>
public class SuggestFromFicheTextQuery : IRequest<Result<FicheSuggestionsDto>>
{
    public const int MaxFragments = 10;
    public const int MaxFragmentLength = 300;

    /// <summary>The most drug names the model is shown: the ones the fragments come close to writing.</summary>
    public const int MaxDrugHints = 30;

    public Guid PatientId { get; set; }

    /// <summary>The reading's unread notes, as the read answered them.</summary>
    public List<string> Fragments { get; set; } = new();

    /// <summary>The fiche's own day, « YYYY-MM-DD »; absent means the cabinet's today.</summary>
    public string? Day { get; set; }
}

public class SuggestFromFicheTextQueryHandler : IRequestHandler<SuggestFromFicheTextQuery, Result<FicheSuggestionsDto>>
{
    private readonly IPatientRepository _patients;
    private readonly IProcedureTypeRepository _procedureTypes;
    private readonly IMedicationCatalogRepository _medications;
    private readonly ICurrentClinicResolver _clinicResolver;
    private readonly IFicheTextRewriter _rewriter;
    private readonly IFicheAiAvailability _ai;
    private readonly ILogger<SuggestFromFicheTextQueryHandler> _logger;

    public SuggestFromFicheTextQueryHandler(
        IPatientRepository patients,
        IProcedureTypeRepository procedureTypes,
        IMedicationCatalogRepository medications,
        ICurrentClinicResolver clinicResolver,
        IFicheTextRewriter rewriter,
        IFicheAiAvailability ai,
        ILogger<SuggestFromFicheTextQueryHandler> logger)
    {
        _patients = patients;
        _procedureTypes = procedureTypes;
        _medications = medications;
        _clinicResolver = clinicResolver;
        _rewriter = rewriter;
        _ai = ai;
        _logger = logger;
    }

    public async Task<Result<FicheSuggestionsDto>> Handle(
        SuggestFromFicheTextQuery request, CancellationToken cancellationToken)
    {
        if (!_ai.IsConfigured)
        {
            return Refused(FicheReadingRefusals.AiUnavailable, FicheReadingRefusals.AiUnavailableCode);
        }

        if (!FicheReadingRequest.TryParseDay(request.Day, out var seanceDay))
        {
            return Refused(FicheReadingRefusals.DayInvalid, FicheReadingRefusals.DayInvalidCode);
        }

        try
        {
            var clinic = await _clinicResolver.GetClinicIdAsync(cancellationToken);
            if (clinic.IsFailure)
            {
                return Result<FicheSuggestionsDto>.Failure(clinic.Error ?? "Unable to resolve current clinic");
            }

            var clinicId = clinic.Value;
            var patient = await _patients.GetByIdAsync(request.PatientId, cancellationToken);
            if (patient is null || patient.ClinicId != clinicId)
            {
                return Result<FicheSuggestionsDto>.Failure(FicheReadingRequest.PatientNotFound);
            }

            var vocabulary = await FicheReadingRequest.LoadVocabularyAsync(
                _procedureTypes, _medications, clinicId, cancellationToken);
            var check = new FicheSuggestionCheck(vocabulary, seanceDay);

            // Bounded before the reader runs; then a fragment holding a plan, money or a warning is not sent.
            var fragments = (request.Fragments ?? new List<string>())
                .Where(f => !string.IsNullOrWhiteSpace(f) && f.Length <= SuggestFromFicheTextQuery.MaxFragmentLength)
                .Distinct(StringComparer.Ordinal)
                .Take(SuggestFromFicheTextQuery.MaxFragments)
                .Where(check.MaySuggest)
                .ToList();
            if (fragments.Count == 0)
            {
                return Result<FicheSuggestionsDto>.Success(new FicheSuggestionsDto());
            }

            var hints = new FicheRewriteHints(
                vocabulary.Acts.Select(a => a.Name.Trim()).Distinct(StringComparer.OrdinalIgnoreCase)
                    .Order(StringComparer.OrdinalIgnoreCase).ToList(),
                check.DrugHints(fragments, SuggestFromFicheTextQuery.MaxDrugHints));

            var rewrite = await _rewriter.RewriteAsync(fragments, hints, cancellationToken);
            switch (rewrite.Status)
            {
                case FicheRewriteStatus.Done:
                    break;
                case FicheRewriteStatus.Busy:
                    return Refused(FicheReadingRefusals.AiBusy, FicheReadingRefusals.AiBusyCode);
                case FicheRewriteStatus.Unavailable:
                    return Refused(FicheReadingRefusals.AiUnavailable, FicheReadingRefusals.AiUnavailableCode);
                default:
                    return Refused(FicheReadingRefusals.AiFailed, FicheReadingRefusals.AiFailedCode);
            }

            var suggestions = new List<FicheSuggestionDto>();
            var answered = rewrite.Fragments
                .Where(f => f.Index >= 0 && f.Index < fragments.Count && f.Text.Length <= FicheTextReader.MaxLength)
                .DistinctBy(f => f.Index)
                .OrderBy(f => f.Index)
                .ToList();
            foreach (var piece in answered)
            {
                if (check.Check(fragments[piece.Index], piece.Text) is { } suggestion)
                {
                    suggestions.Add(new FicheSuggestionDto
                    {
                        Source = suggestion.Source,
                        // A model's rewrite never picks a séance: the doctor's own words do, in the reading.
                        Acts = suggestion.Acts
                            .Select(a => FicheReadingRequest.ToDto(a with { StepRank = null, StepLabel = null }))
                            .ToList(),
                        Medications = suggestion.Medications.Select(FicheReadingRequest.ToDto).ToList(),
                        ReplacesSource = suggestion.ReplacesSource,
                    });
                }
            }

            // Counts only, never a word: how often the check overrules the model is what tunes the prompt.
            _logger.LogInformation(
                "Fiche suggestions: {Asked} sent, {Answered} rewritten, {Kept} kept, {Dropped} dropped by the check",
                fragments.Count, answered.Count, suggestions.Count, answered.Count - suggestions.Count);

            return Result<FicheSuggestionsDto>.Success(new FicheSuggestionsDto { Suggestions = suggestions });
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            // The browser left (a newer fill, the fiche closed): nobody reads this answer, and it is no fault to log.
            return Refused(FicheReadingRefusals.AiFailed, FicheReadingRefusals.AiFailedCode);
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            return Result<FicheSuggestionsDto>.Failure(ErrorMessages.Generic, new FicheReadingFailure(ex));
        }
    }

    private static Result<FicheSuggestionsDto> Refused(string sentence, string code) =>
        Result<FicheSuggestionsDto>.Failure(sentence, code);
}
