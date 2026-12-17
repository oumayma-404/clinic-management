namespace ClinicManagement.Application.Features.Subscriptions.Referrals;

/// <summary>
/// The parrainage refusals: each French sentence beside its code, in one place (<c>SubscriptionRefusals</c>' shape).
/// Clients branch on the code, never on the sentence.
/// </summary>
public static class ReferralRefusals
{
    public const string UnknownCodeCode = "referral_code_unknown";
    public const string UnknownCode = "Ce code de parrainage n'existe pas. Vérifiez-le auprès de votre confrère.";

    public const string OwnCodeCode = "referral_code_own";
    public const string OwnCode = "C'est le code de votre propre cabinet : il sert à inviter vos confrères.";

    public const string AlreadySetCode = "referral_already_set";
    public const string AlreadySet = "Votre cabinet a déjà été parrainé.";

    public const string TooLateCode = "referral_too_late";
    public const string TooLate =
        "Un code de parrainage se saisit avant le premier paiement de l'abonnement.";

    public const string RewardsNeedPaymentCode = "referral_rewards_need_payment";
    public const string RewardsNeedPayment =
        "Les remises parrainage s'appliquent à un paiement, avec le tarif avant remise et le montant reçu.";

    public const string RewardsChangedCode = "referral_rewards_changed";
    public const string RewardsChanged =
        "Les remises parrainage de ce cabinet ont changé depuis l'ouverture du formulaire. Rechargez la page.";
}
