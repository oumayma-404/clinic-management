namespace ClinicManagement.Application.Common.Interfaces;

/// <summary>
/// « Remplir la fiche », second reading: a model on this deployment's own server rewrites the fragments the reader
/// could not place into plain dental words. It returns TEXT only — the reader reads that text and
/// <c>FicheSuggestionCheck</c> holds it against the doctor's words, so the model never names an id or writes a field.
///
/// <para>⚠️ The fragments are patient data: never logged, and sent nowhere but this deployment's own worker.</para>
/// </summary>
public interface IFicheTextRewriter
{
    /// <summary>Never throws for the worker's sake: a busy, absent or failing worker is a <see cref="FicheRewriteStatus"/>.</summary>
    Task<FicheRewrite> RewriteAsync(
        IReadOnlyList<string> fragments, FicheRewriteHints hints, CancellationToken cancellationToken);
}

/// <summary>What the model is told about the cabinet: its act names, and the drugs the fragments come close to naming.</summary>
public sealed record FicheRewriteHints(IReadOnlyList<string> ActNames, IReadOnlyList<string> DrugNames);

public enum FicheRewriteStatus
{
    Done,

    /// <summary>Another rewrite holds the worker and the wait ran out.</summary>
    Busy,

    /// <summary>No worker is configured, or it does not answer.</summary>
    Unavailable,

    /// <summary>It answered late, with an error, or with something that is not the agreed JSON.</summary>
    Failed,
}

public sealed record FicheRewrite(FicheRewriteStatus Status, IReadOnlyList<RewrittenFragment> Fragments)
{
    public static FicheRewrite Refused(FicheRewriteStatus status) => new(status, Array.Empty<RewrittenFragment>());
}

/// <param name="Index">The fragment's position in the request.</param>
public sealed record RewrittenFragment(int Index, string Text);
