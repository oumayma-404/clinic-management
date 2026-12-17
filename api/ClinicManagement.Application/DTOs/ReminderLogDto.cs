using ClinicManagement.Domain.Common;

namespace ClinicManagement.Application.DTOs;

/// <summary>
/// The « Rappels » page in one read: a page of the delivery log plus the three clinic-wide counters above it.
/// </summary>
/// <param name="Page">
/// The filtered, ordered page of outbox rows — newest due first.
/// </param>
/// <param name="SentToday">Sent during the clinic's <b>local</b> day.</param>
/// <param name="Pending">Queued and not yet resolved, of any age.</param>
/// <param name="FailedRecent">
/// Failed within <see cref="Queries.GetClinicReminderLogQuery.FailedWindowDays"/> days.
/// <para>Not "today", deliberately: a send that failed at 23:00 would drop out of the counter at midnight, before
/// anyone arrived to see it. A failure is the one counter here that must survive the night.</para>
/// </param>
/// <param name="Blocked">
/// Queued but not sendable — the channel is off, unconfigured or unimplemented (L3a).
/// <para>The counter this whole status exists for. A queue that silently stops sending is the defect; « N rappels
/// bloqués » with the reason beside each row is what makes it a thing someone can fix. Unbounded by date, like
/// <paramref name="Pending"/>: the oldest blocked row is the one most worth noticing.</para>
/// </param>
/// <param name="HeldByAllowance">
/// How many of <paramref name="Blocked"/> are waiting on the WhatsApp reminder forfait rather than on a channel
/// (<c>vendor-whatsapp-messaging-quota</c> AC-4.9).
/// <para>⚠️ A <b>subset</b> of <paramref name="Blocked"/> and not a fifth status — see
/// <c>ReminderLogCounts.HeldByAllowance</c>. It exists because « 12 bloqués » cannot tell a practice whether to
/// configure a channel or ask us for more messages, which are the two entirely different actions behind that one
/// number.</para>
/// </param>
/// <param name="HeldBySender">
/// How many of <paramref name="Blocked"/> are waiting on the WhatsApp <b>sender</b> — an unapproved template or a
/// number Meta has stopped. See <c>ReminderLogCounts.HeldBySender</c> for why this is not folded into
/// <paramref name="HeldByAllowance"/>: the two have different remedies, and the practice can act on neither if it
/// is told the wrong one.
/// </param>
/// <param name="SendingChannels">
/// The channels that can send right now (`SMS`, `WhatsApp`) — switched on AND configured, resolved server-side.
/// The page used to <i>infer</i> « nothing is configured » from an empty log, which read false the day a cabinet
/// switched SMS on and had not had an appointment since. No credential travels here, so every role may read it.
/// </param>
/// <param name="StatusCounts">
/// The rows per status for the period and channel on screen, the status filter left out — what each status chip
/// will list when tapped. Null only from a caller that predates it.
/// </param>
public record ReminderLogDto(
    PagedResult<ReminderStatusDto> Page,
    int SentToday,
    int Pending,
    int FailedRecent,
    int Blocked,
    int HeldByAllowance,
    int HeldBySender,
    IReadOnlyList<string> SendingChannels,
    bool WhatsAppOffered = false,
    ReminderLogStatusCountsDto? StatusCounts = null);

/// <summary>How many log rows are in each status — see <see cref="ReminderLogDto.StatusCounts"/>.</summary>
public record ReminderLogStatusCountsDto(int Sent, int Pending, int Blocked, int Failed);
