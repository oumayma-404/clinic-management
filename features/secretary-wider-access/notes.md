# La secrétaire fait le travail clinique et les devis — 2026-11-28

Owner's call, 2026-11-28 (emergency, a new cabinet's secretary and gestionnaire were blocked).

## What she may now do (was admin / doctor / gestionnaire only)

| Area | Endpoints opened (now inherit the controller's `AnyClinicRole`) |
|---|---|
| Devis / traitements | every `TreatmentPlansController` action except the three money corrections below |
| Dossier patient | delete a fiche (+ its preview), a document, an antécédent médical / familial, a file, a folder |
| Patients | delete (+ deletion check), archive, unarchive, merge a duplicate, CSV import (+ preview) |
| Catalogues | actes (`DentalActs`), types de procédures (+ matériaux, defaults), médicaments, stock article delete + expiry window |
| Fiche | « Corriger la note » from the fiche (`UpdateDentalRecordCommand` no longer checks the role) |

## What stays closed to her

- Money corrections on a devis: void an échéance payment, mark its cheque « encaissé » (`AdminOrDoctor`), write off (`AdminOrManager`).
- Every other row of the earlier table: money screens, note corrections on « Factures », team, cabinet setup, « Patient suivant ».

## Where it is enforced

- Server: the method-level `[Authorize]` was removed, so the class's `AnyClinicRole` applies.
- Screens: `isClinicMember(role)` in `web/lib/auth/can.ts` replaced the old gates (patient page deletes, patient delete, import, devis export, séances editor, procedure types, médicaments page + rail row, stock expiry card).
- Guards: `TreatmentPlansControllerAuthorizationTests`, `ClinicalRecordAccessTests`, `ClinicalRecordDeletionAuthorizationTests`, `AdminSurfaceCoverageTests`, `MedicationsControllerAuthorizationTests`, `DentalActCatalogAuthorizationTests`, `DentalRecordCorrectionTests` now pin the open state.

⚠️ This reverses the « record yes, erase no » charter written in `AuthorizationPolicies`. Every write is still attributed in the journal (`AuditSaveChangesInterceptor`).
