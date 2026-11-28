using System.Reflection;
using Microsoft.AspNetCore.Authorization;
using ClinicManagement.API.Controllers;
using ClinicManagement.Application.Common.Authorization;
using Xunit;

namespace ClinicManagement.UnitTests.Api;

/// <summary>
/// [AC-24a] Pins the treatment-plan endpoints' authorization surface, action by action.
///
/// <para><b>Rewritten by <c>adoption-qa-i-access-control-and-audit</c> (I1).</b> The old split was
/// « financial reversal -> <c>AdminOrDoctor</c>, everything else -> no method policy, inheriting a bare
/// <c>[Authorize]</c> ». That bare class attribute meant *any authenticated user, any role*, so the second group
/// was not a decision — it was the absence of one, and it let a secretary create, price, accept and delete a
/// devis. The class-level policy is now <c>AnyClinicRole</c> and the split is deliberate on both sides:</para>
///
/// <list type="bullet">
///   <item><b><c>AdminOrDoctor</c> — authoring or altering the plan.</b> Creating one numbers *and* accepts it in
///   the same save, so a gapless devis number is consumed and the amount enters « Solde patient » and
///   « Créances » immediately. That is a clinical decision with a fiscal consequence.</item>
///   <item><b>Class policy — collecting on it and printing it.</b> Recording an échéance payment and producing a
///   receipt or the devis PDF is reception's job, and gating it would break the front desk (the spec's own
///   critical edge case).</item>
/// </list>
///
/// <para>The <c>ReorderItems</c> row moved groups, and that is worth reading: it used to justify itself as
/// « cosmetic — matches the unpoliced accept/complete ». Those are no longer unpoliced, so the analogy had
/// inverted; and the sequence is what the workspace proposes booking next, which is a treatment decision.</para>
///
/// <para>This class stays even though <c>ControllerAuthorizationCoverageTests</c> now proves *every* action
/// carries a named policy: that guard cannot know which policy is the RIGHT one for a devis. Both are needed —
/// one refuses an unclassified action anywhere, this one pins the intent on the controller where money and
/// clinical authorship meet.</para>
/// </summary>
public class TreatmentPlansControllerAuthorizationTests
{
    /// <summary>
    /// Authoring or altering the plan — a clinical decision with a fiscal consequence. Same class as invoice
    /// cancel / avoir.
    /// </summary>
    private static readonly string[] AdminOrDoctorActions =
    {
        // Voiding an installment payment alters what the patient has paid — a money correction, not devis work.
        nameof(TreatmentPlansController.VoidInstallmentPayment),
        // Marking an échéance cheque encaissé en banque belongs to « Chèques », a clinic-wide money screen.
        nameof(TreatmentPlansController.SetInstallmentPaymentBanked),
    };

    /// <summary>
    /// The one door narrower than <c>AdminOrDoctor</c>.
    ///
    /// <para>« Passer la créance en perte » abandons money the cabinet is owed, and the figure it records is
    /// what the practice reports as a loss. That is not a clinical decision and it is not reception's — it is
    /// the owner's, and it is the only operation on this controller that is true of. It is reversible through
    /// « Reprendre le traitement », which is `AdminOrDoctor` deliberately: undoing a write-off puts the créance
    /// back, which harms nobody.</para>
    /// </summary>
    private static readonly string[] AdminOnlyActions =
    {
        nameof(TreatmentPlansController.WriteOffPlan),
    };

    /// <summary>
    /// Reading the plan, collecting on it, printing it — reception's job, so they run on the controller's
    /// <c>AnyClinicRole</c> with no method-level policy of their own.
    /// </summary>
    private static readonly string[] AnyClinicRoleActions =
    {
        nameof(TreatmentPlansController.GetPlans),
        nameof(TreatmentPlansController.GetPlan),
        // The one row that must never tighten: reception takes the money. Gating this is the spec's own
        // « the product becomes unusable at the front desk » failure.
        nameof(TreatmentPlansController.RecordInstallmentPayment),
        nameof(TreatmentPlansController.GetDevisPdf),
        nameof(TreatmentPlansController.GetInstallmentReceiptPdf),
        // « Traitements en cours » — the acts started and not finished, with the next step to book. Reception is
        // exactly who acts on this list, which is the same reasoning that kept the visit-closure worklist off
        // the AdminOrDoctor dashboard endpoint. It carries no money figure at all, which is what makes the
        // wider audience safe: a devis total or a « reste à payer » on it would put it in the group above.
        nameof(TreatmentPlansController.GetTreatmentsInProgress),
        // The candidate séances behind « C'est la suite d'une séance précédente ? ». A READ, and reception books
        // the visit that finishes a treatment — the same reasoning as the worklist above. It is deliberately NOT
        // grouped with its own write one row down: this returns figures from a note the patient has already been
        // handed (« reste 200 DT sur F-2026-0142 »), which is that patient's own balance rather than the clinic's
        // — the distinction `GetPatientBillingSummaryQuery` is already open to reception for.
        nameof(TreatmentPlansController.GetContinuableActs),
        // « Suites à planifier » — the clinic-wide list of acts marked « non terminé ». Classified with
        // `GetContinuableActs` and for exactly its reason, since it carries the same figure: what is still owed
        // on the note d'honoraires that already bills the séance. That is the patient's own balance, which
        // reception already reads through `GetPatientBillingSummaryQuery`, and never the clinic's book. Booking
        // the visit that finishes the work is reception's job, so a read only the dentist could open would be a
        // worklist the person who works it cannot see — the mistake « À clôturer » was built to avoid.
        nameof(TreatmentPlansController.GetUnfinishedActs),
        // « Régler le devis » (S3) — one payment spread over the échéancier. Classified with
        // `RecordInstallmentPayment` and for exactly its reason: reception takes the money, and the only
        // difference is that this one does not make the person at the desk pick which line it lands on.
        nameof(TreatmentPlansController.SettlePlan),
        // « Suivre ce traitement » — the booking dialog's default split of a multi-séance act. It creates an
        // un-numbered Draft: no devis number, no échéancier, no créance. Reception books those acts, and gating it
        // made every such booking a 403 at the desk (devis-fiche-rdv-flexibility E3).
        nameof(TreatmentPlansController.StartTreatment),
        // Its undo, when the booking that minted the plan was never created. The command itself accepts only a
        // plan minutes old with no visit and no money, so it cannot reach a colleague's devis.
        nameof(TreatmentPlansController.DiscardBookingPlan),
        // Owner's call, 2026-11-28: the secretary edits the price and the remise of an act on a treatment.
        nameof(TreatmentPlansController.AmendPlan),
        nameof(TreatmentPlansController.SetItemDiscount),
        // Owner's call, 2026-11-28: the secretary does all the devis and treatment work a dentist does.
        nameof(TreatmentPlansController.UncancelPlan),
        nameof(TreatmentPlansController.WithdrawItem),
        nameof(TreatmentPlansController.RestoreItem),
        nameof(TreatmentPlansController.DetachNote),
        nameof(TreatmentPlansController.ReassignPatient),
        nameof(TreatmentPlansController.SetPlanDoctor),
        nameof(TreatmentPlansController.CancelPlan),
        nameof(TreatmentPlansController.ReviseInstallments),
        nameof(TreatmentPlansController.StopTreatment),
        nameof(TreatmentPlansController.ReopenTreatment),
        nameof(TreatmentPlansController.IssueDevis),
        nameof(TreatmentPlansController.ExportPlans),
        nameof(TreatmentPlansController.CreatePlan),
        nameof(TreatmentPlansController.UpdatePlan),
        nameof(TreatmentPlansController.AcceptPlan),
        nameof(TreatmentPlansController.CompletePlan),
        nameof(TreatmentPlansController.DeletePlan),
        nameof(TreatmentPlansController.ReorderItems),
        nameof(TreatmentPlansController.MarkItemDone),
        nameof(TreatmentPlansController.UnmarkItemDone),
        nameof(TreatmentPlansController.UnmarkItemStep),
        nameof(TreatmentPlansController.SetItemSteps),
        nameof(TreatmentPlansController.ContinueRecordedAct),
        nameof(TreatmentPlansController.DuplicatePlan),
        nameof(TreatmentPlansController.RelinkSeance),
    };

    [Theory]
    [MemberData(nameof(AdminOrDoctorActionData))]
    public void Financial_Reversal_Endpoints_Exclude_The_Secretary(string action) // [AC-24a]
    {
        var method = typeof(TreatmentPlansController).GetMethod(action)!;
        var authorize = method.GetCustomAttribute<AuthorizeAttribute>();

        // The gestionnaire joined these (2026-11-27) — except marking a cheque banked, which belongs to « Chèques »,
        // a money screen he does not get.
        var expected = action == nameof(TreatmentPlansController.SetInstallmentPaymentBanked)
            ? AuthorizationPolicies.AdminOrDoctor
            : AuthorizationPolicies.AdminDoctorOrManager;
        Assert.NotNull(authorize);
        Assert.Equal(expected, authorize!.Policy);
    }

    [Theory]
    [MemberData(nameof(AnyClinicRoleActionData))]
    public void Collection_And_Print_Endpoints_Carry_No_Method_Level_Policy(string action) // [AC-24a][I1]
    {
        var method = typeof(TreatmentPlansController).GetMethod(action)!;
        var authorize = method.GetCustomAttribute<AuthorizeAttribute>();

        // They inherit the class-level AnyClinicRole; adding a role policy here would take the till away from
        // reception, which is the one change this feature must not make.
        Assert.True(authorize is null || string.IsNullOrEmpty(authorize.Policy),
            $"{action} gained a method-level policy — if that is deliberate, move it into AdminOrDoctorActions "
            + "and check it is not one of the rows reception needs.");
    }

    // [I1] The class-level gate is a NAMED policy now, not a bare [Authorize]. Before this, the second group
    // above inherited « any authenticated user, any role » — so the group was not a decision at all.
    [Fact]
    public void Controller_Carries_The_AnyClinicRole_Policy_At_Class_Level() // [AC-24a][I1]
    {
        var authorize = typeof(TreatmentPlansController).GetCustomAttribute<AuthorizeAttribute>();

        Assert.NotNull(authorize);
        Assert.Equal(AuthorizationPolicies.AnyClinicRole, authorize!.Policy);
    }

    // [AC-24a] A devis is patient financial data — no endpoint here may ever be anonymous. In Local mode the
    // fail-closed FallbackPolicy would already 401 an un-attributed action; this keeps Cloud honest too.
    [Fact]
    public void No_Endpoint_Is_Anonymous()
    {
        var anonymous = typeof(TreatmentPlansController)
            .GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
            .Where(m => m.GetCustomAttribute<AllowAnonymousAttribute>() != null)
            .Select(m => m.Name)
            .ToList();

        Assert.Empty(anonymous);
    }

    // Guards the two arrays above against drift: a newly added action must be classified here, not silently
    // inherit whatever the class-level gate happens to be.
    [Fact]
    public void Every_Action_Is_Classified_By_This_Test()
    {
        var actions = typeof(TreatmentPlansController)
            .GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
            .Where(m => !m.IsSpecialName)
            .Select(m => m.Name)
            .ToHashSet();

        var classified = AdminOrDoctorActions
            .Concat(AnyClinicRoleActions)
            .Concat(AdminOnlyActions)
            .ToHashSet();

        Assert.Empty(actions.Except(classified));
    }

    [Theory]
    [MemberData(nameof(AdminOnlyActionData))]
    public void Loss_Recognition_Requires_AdminOrManager(string action)
    {
        var method = typeof(TreatmentPlansController).GetMethod(action);
        Assert.NotNull(method);
        var authorize = method!.GetCustomAttribute<AuthorizeAttribute>();
        Assert.NotNull(authorize);
        Assert.Equal(AuthorizationPolicies.AdminOrManager, authorize!.Policy);
    }

    public static IEnumerable<object[]> AdminOnlyActionData() => AdminOnlyActions.Select(a => new object[] { a });

    public static IEnumerable<object[]> AdminOrDoctorActionData() => AdminOrDoctorActions.Select(a => new object[] { a });
    public static IEnumerable<object[]> AnyClinicRoleActionData() => AnyClinicRoleActions.Select(a => new object[] { a });
}
