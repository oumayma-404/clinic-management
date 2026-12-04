namespace ClinicManagement.API.Models;

/// <summary>A « Dictée de séance » as the browser posts it: the recorded audio and how long the recorder ran.</summary>
public class DictationUploadRequest
{
    public IFormFile? Audio { get; set; }

    public int DurationSeconds { get; set; }
}
