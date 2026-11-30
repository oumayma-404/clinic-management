using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.API.BackgroundJobs;
using Hangfire;

namespace ClinicManagement.API.Services;

/// <summary>Runs inside the request that asks — it only enqueues. <see cref="IDocumentPdfQueue"/> over the same <see cref="PdfGenerationJob"/> the editor's save queues.</summary>
public sealed class HangfireDocumentPdfQueue : IDocumentPdfQueue
{
    private readonly IBackgroundJobClient _jobs;
    private readonly ILogger<HangfireDocumentPdfQueue> _logger;

    public HangfireDocumentPdfQueue(IBackgroundJobClient jobs, ILogger<HangfireDocumentPdfQueue> logger)
    {
        _jobs = jobs;
        _logger = logger;
    }

    public void QueueRegeneration(Guid documentId)
    {
        try
        {
            _jobs.Enqueue<PdfGenerationJob>(job => job.GenerateAndAttachPdfAsync(documentId, CancellationToken.None));
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Could not queue the PDF re-render of document {DocumentId}", documentId);
        }
    }
}
