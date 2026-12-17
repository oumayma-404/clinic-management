namespace ClinicManagement.Application.Common.Interfaces;

/// <summary>
/// Re-renders the PDF attached to a saved document, in the background. Best-effort: a failure to queue never fails
/// the save that asked for it — the document itself is already right, and its PDF is re-drawn on the next print.
/// </summary>
public interface IDocumentPdfQueue
{
    void QueueRegeneration(Guid documentId);
}
