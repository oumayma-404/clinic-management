using ClinicManagement.API.Controllers.Platform;
using ClinicManagement.API.Models;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.Platform;
using ClinicManagement.Application.Features.Platform.Commands;
using ClinicManagement.Application.Features.Platform.Dtos;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Api;

/// <summary>
/// « Envoyer l'annonce »: the status each refusal reaches the console with. A queued send enqueues a Hangfire job, so
/// only the refusals and a repeat (which queues nothing) are driven here — PlatformNewsControllerTests' shape.
/// </summary>
public class RemindersAnnouncementControllerTests
{
    private static PlatformMessagingController Controller(Result<PlatformRemindersAnnouncementQueuedDto> answer)
    {
        var mediator = new Mock<IMediator>();
        mediator.Setup(m => m.Send(It.IsAny<IRequest<Result<PlatformRemindersAnnouncementQueuedDto>>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(answer);
        return new PlatformMessagingController(mediator.Object) { ControllerContext = new() { HttpContext = new DefaultHttpContext() } };
    }

    [Theory]
    [InlineData(SetClinicRemindersIncludedFromConsoleCommandHandler.UnknownClinicCode, StatusCodes.Status404NotFound)]
    [InlineData(SetClinicRemindersIncludedFromConsoleCommandHandler.NotSoldCode, StatusCodes.Status404NotFound)]
    [InlineData(SendRemindersAnnouncementFromConsoleCommandHandler.RemindersOffCode, StatusCodes.Status409Conflict)]
    [InlineData(PlatformNewsRules.InvalidCode, StatusCodes.Status400BadRequest)]
    public async Task A_Refused_Announcement_Reaches_The_Console_With_A_Status_Matching_Its_Code(string code, int status)
    {
        var controller = Controller(Result<PlatformRemindersAnnouncementQueuedDto>.Failure("refusé", code));

        var response = await controller.SendRemindersAnnouncement(
            Guid.NewGuid(), new SendRemindersAnnouncementRequest(Guid.NewGuid()), CancellationToken.None);

        Assert.Equal(status, (response.Result as ObjectResult)?.StatusCode);
    }

    [Fact]
    public async Task An_Activation_Already_Announced_Is_Answered_Without_Queueing_Anything()
    {
        var first = new PlatformRemindersAnnouncementQueuedDto(Guid.NewGuid(), 2, AlreadySent: true);
        var controller = Controller(Result<PlatformRemindersAnnouncementQueuedDto>.Success(first));

        // Reaching Hangfire here would throw: no JobStorage is configured in this suite.
        var response = await controller.SendRemindersAnnouncement(
            Guid.NewGuid(), new SendRemindersAnnouncementRequest(Guid.NewGuid()), CancellationToken.None);

        Assert.Same(first, Assert.IsType<AcceptedResult>(response.Result).Value);
    }
}
