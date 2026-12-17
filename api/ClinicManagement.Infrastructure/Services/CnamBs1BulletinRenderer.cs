using System.Globalization;
using System.Text.Json;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Domain.ValueObjects;
using Microsoft.Extensions.Logging;
using PdfSharp.Drawing;
using PdfSharp.Pdf;
using PdfSharp.Pdf.IO;

namespace ClinicManagement.Infrastructure.Services;

// Renders a "bulletin-cnam" document by stamping its data onto the genuine CNAM BS1 form
// (Assets/BS1.pdf) at calibrated coordinates, so the printed output is an acceptable official
// Bulletin de soins rather than a custom-drawn table.
//
// Coordinates are PDF points in PdfSharp's top-left-origin space, calibrated to the bundled 2-page
// A4-landscape BS1 (841.89 × 595.276). Only the dentist-relevant regions are filled; every other
// section of the form is left blank (physical stamp/signature included). A prothèse act (STMDLP section VI)
// goes in the « Prothèses dentaires » table (5 rows), every other act in the soins table (6 rows); when either
// is full, extra copies of the identity+acts page are appended so nothing is dropped.
internal sealed class CnamBs1BulletinRenderer
{
    private const string AssetRelativePath = "Assets/BS1.pdf";

    // Optional: when supplied, malformed acts JSON (silently rendered as an act-less form) is surfaced
    // as a Warning so an operator can discover why a bulletin came out with no acts.
    private readonly ILogger? _logger;

    public CnamBs1BulletinRenderer()
    {
    }

    public CnamBs1BulletinRenderer(ILogger logger)
    {
        _logger = logger;
    }

    // ---- Fonts ----
    private const string FontFamily = "bs1-sans";
    private static XFont FieldFont => new(FontFamily, 10, XFontStyleEx.Regular);
    private static XFont TableFont => new(FontFamily, 8, XFontStyleEx.Regular);
    private static XFont TickFont => new(FontFamily, 10, XFontStyleEx.Bold);
    private static XFont DigitFont => new(FontFamily, 11, XFontStyleEx.Regular);

    // ================= PAGE 0 (identity + assuré/malade + dental acts) =================

    // Identifiant Unique — 10 digit cells (centres) sharing one vertical band.
    private static readonly double[] IduCellCentersX = { 555, 571, 587, 603, 618, 634, 650, 665, 681, 697 };
    private const double IduCellTopY = 175.5;
    private const double IduCellHeight = 20.5;
    private const double IduCellWidth = 14;

    // Régime checkboxes (draw an X centred in the box).
    private static readonly XRect RegimeCnss = new(548.8, 205.1, 14.0, 8.7);
    private static readonly XRect RegimeCnrps = new(625.2, 205.1, 14.0, 8.7);
    private static readonly XRect RegimeConvention = new(755.6, 205.1, 13.4, 8.7);

    // Assuré social dotted-line baselines.
    private const double AssureFieldX = 508;
    private const double AssurePrenomBaselineY = 250;
    private const double AssureNomBaselineY = 269;
    private const double AssureAdresseBaselineY = 287;
    private const double AssureCodePostalX = 520;
    private const double AssureCodePostalBaselineY = 324;

    // "Le malade" lien option cells (draw an X near the left inside each cell).
    private static readonly XRect LienAscendant = new(483.4, 363.6, 67.0, 16.2);
    private static readonly XRect LienEnfant = new(562.9, 363.6, 55.0, 16.2);
    private static readonly XRect LienConjoint = new(630.5, 363.6, 53.0, 16.2);
    private static readonly XRect LienAssureSocial = new(696.9, 363.6, 63.0, 16.2);

    // Malade identity dotted-line baselines.
    private const double MaladePrenomX = 509;
    private const double MaladePrenomBaselineY = 410;
    private const double MaladeNomX = 500;
    private const double MaladeNomBaselineY = 428;
    private const double MaladeNaissanceX = 548;
    private const double MaladeNaissanceBaselineY = 447;
    private const double MaladeTelX = 606;
    private const double MaladeTelBaselineY = 464;

    // The two dental tables share their columns' order; only the rows and a few rules differ.
    // Widths run to the next column minus a small gutter: a cell's text is shrunk to fit, so a multi-tooth
    // "35, 38, 44" in the narrow DENT column never overflows into its neighbour.
    private sealed record ActTable(
        double FirstRowTopY, double RowHeight, int Rows,
        double CodeActeX, double CodeActeWidth, double CotationWidth, double HonorairesWidth, double CodeProfWidth);

    // « Consultations et actes de soins dentaires » — 6 rows.
    private static readonly ActTable SoinsTable = new(94.0, 23.66, 6, 134, 82, 20, 44, 46);

    // « Prothèses dentaires » — 5 rows, measured on the asset (rules at 434.3 … 552.5).
    private static readonly ActTable ProthesesTable = new(434.3, 23.64, 5, 136, 80, 22, 42, 45);

    private const double ActRowBaselineOffsetY = 15; // text baseline offset within a table row.
    private const double ActColDateX = 62;
    private const double ActColDentX = 107;
    private const double ActColCotationX = 219;
    private const double ActColHonorairesRightX = 286;
    private const double ActColCodeProfX = 291;
    private const double ActColDateWidth = 42;
    private const double ActColDentWidth = 25;
    private const double TableFontMinSize = 5;

    public byte[] Render(MedicalDocumentPdfData data)
    {
        Bs1FontResolver.EnsureInstalled();

        var templatePath = Path.Combine(AppContext.BaseDirectory, "Assets", "BS1.pdf");
        if (!File.Exists(templatePath))
        {
            throw new InvalidOperationException(
                $"Génération du bulletin CNAM impossible : le formulaire officiel BS1 est introuvable "
                + $"({AssetRelativePath}). Réinstallez l'application ou restaurez le fichier avant de réessayer.");
        }

        byte[] templateBytes;
        try
        {
            templateBytes = File.ReadAllBytes(templatePath);
        }
        catch (Exception ex)
        {
            throw new InvalidOperationException(
                "Génération du bulletin CNAM impossible : le formulaire officiel BS1 est illisible. "
                + "Réinstallez l'application ou restaurez le fichier avant de réessayer.", ex);
        }

        var model = Bs1Model.From(data);
        if (model.ActsMalformed)
        {
            _logger?.LogWarning(
                "Bulletin CNAM : le contenu « acts » est mal formé et a été ignoré — le formulaire est rendu sans actes.");
        }

        var pages = Paginate(model.Acts);

        using var document = OpenTemplate(templateBytes);

        StampAssureAndMalade(document.Pages[0], model);
        // The cadre de soins (MO · hospitalisation · grossesse) is left blank: the dentist ticks it by hand.
        StampPageActs(document.Pages[0], pages[0]);

        // AC-4: overflow acts get appended copies of the identity+acts page so no act is dropped.
        // The import source must be opened in Import mode (PdfSharp forbids importing a page from a
        // Modify-mode document); a single Import-mode document can serve every AddPage, so it is opened
        // once before the loop rather than re-parsed per extra page. AddPage returns the imported page
        // now owned by `document`, which is Modify-mode and can therefore be stamped in place.
        if (pages.Count > 1)
        {
            using var importSource = PdfReader.Open(new MemoryStream(templateBytes), PdfDocumentOpenMode.Import);
            for (var page = 1; page < pages.Count; page++)
            {
                var appended = document.AddPage(importSource.Pages[0]);
                StampAssureAndMalade(appended, model);
                StampPageActs(appended, pages[page]);
            }
        }

        using var output = new MemoryStream();
        document.Save(output);
        return output.ToArray();

        void StampPageActs(PdfPage target, ActPage page)
        {
            StampActs(target, page.Soins, SoinsTable, model.DoctorCodeProfessionnel);
            StampActs(target, page.Protheses, ProthesesTable, model.DoctorCodeProfessionnel);
        }
    }

    private sealed record ActPage(IReadOnlyList<Bs1Act> Soins, IReadOnlyList<Bs1Act> Protheses);

    // One sheet per 6 soins or 5 prothèses, whichever needs more; always at least the form itself.
    private static List<ActPage> Paginate(IReadOnlyList<Bs1Act> acts)
    {
        var soins = Chunk(acts.Where(a => !a.Prothese).ToList(), SoinsTable.Rows);
        var protheses = Chunk(acts.Where(a => a.Prothese).ToList(), ProthesesTable.Rows);
        var count = Math.Max(1, Math.Max(soins.Count, protheses.Count));
        return Enumerable.Range(0, count)
            .Select(i => new ActPage(
                i < soins.Count ? soins[i] : new List<Bs1Act>(),
                i < protheses.Count ? protheses[i] : new List<Bs1Act>()))
            .ToList();
    }

    private static PdfDocument OpenTemplate(byte[] templateBytes)
        => PdfReader.Open(new MemoryStream(templateBytes), PdfDocumentOpenMode.Modify);

    private static List<List<Bs1Act>> Chunk(IReadOnlyList<Bs1Act> acts, int rowsPerPage)
    {
        var pages = new List<List<Bs1Act>>();
        for (var i = 0; i < acts.Count; i += rowsPerPage)
        {
            pages.Add(acts.Skip(i).Take(rowsPerPage).ToList());
        }

        return pages;
    }

    // An instance method (its siblings are static) because the identifiant-unique comb below reports an
    // over-length value through _logger.
    private void StampAssureAndMalade(PdfPage page, Bs1Model model)
    {
        using var gfx = XGraphics.FromPdfPage(page, XGraphicsPdfPageOptions.Append);

        // Build each font once per page rather than re-constructing on every cell/field access.
        var digitFont = DigitFont;
        var tickFont = TickFont;
        var fieldFont = FieldFont;
        var tableFont = TableFont;

        // Identifiant Unique — one character per cell, left to right.
        var idu = model.IdentifiantUnique;

        // A number longer than the cells is left blank for the patient to write by hand — a cut-off one is wrong.
        if (idu.Length > IduCellCentersX.Length)
        {
            _logger?.LogWarning(
                "Bulletin CNAM : l'identifiant unique compte {DigitCount} chiffres pour {CellCount} cases sur le "
                + "formulaire — laissé vide.",
                idu.Length, IduCellCentersX.Length);
            idu = string.Empty;
        }

        for (var i = 0; i < idu.Length && i < IduCellCentersX.Length; i++)
        {
            var cell = new XRect(IduCellCentersX[i] - IduCellWidth / 2, IduCellTopY, IduCellWidth, IduCellHeight);
            DrawCentered(gfx, idu[i].ToString(), digitFont, cell);
        }

        // Régime — tick exactly the selected option (unknown value → nothing ticked).
        //
        // ⚠️ The cases are `CnamInfo`'s constants, not literals retyped here. These strings are also what the
        // patient dialog offers and what the write-path validation accepts, and they used to be three
        // independent copies of a French label — « Convention bilatérale » carries an accent, so a single
        // mismatch in casing or diacritics printed an EMPTY régime box while every layer reported success.
        // Matching on a shared const makes that a compile-time fact.
        switch (model.Regime)
        {
            case CnamInfo.RegimeCnss:
                DrawCentered(gfx, "X", tickFont, RegimeCnss);
                break;
            case CnamInfo.RegimeCnrps:
                DrawCentered(gfx, "X", tickFont, RegimeCnrps);
                break;
            case CnamInfo.RegimeConventionBilaterale:
                DrawCentered(gfx, "X", tickFont, RegimeConvention);
                break;
        }

        // L'assuré social.
        DrawLeft(gfx, model.AssureFirstName, fieldFont, AssureFieldX, AssurePrenomBaselineY);
        DrawLeft(gfx, model.AssureLastName, fieldFont, AssureFieldX, AssureNomBaselineY);
        DrawLeft(gfx, model.AssureAddress, fieldFont, AssureFieldX, AssureAdresseBaselineY);
        DrawLeft(gfx, model.AssurePostalCode, fieldFont, AssureCodePostalX, AssureCodePostalBaselineY);

        // Le malade — lien + rang.
        // Same reasoning as the régime switch above — `CnamInfo`'s constants, never retyped literals.
        var lienCell = model.MaladeLien switch
        {
            CnamInfo.LienAssureLuiMeme => (XRect?)LienAssureSocial,
            CnamInfo.LienConjoint => LienConjoint,
            CnamInfo.LienEnfant => LienEnfant,
            CnamInfo.LienAscendant => LienAscendant,
            _ => null,
        };
        if (lienCell.HasValue)
        {
            var cell = lienCell.Value;
            DrawCentered(gfx, "X", tickFont, new XRect(cell.X + 1.5, cell.Y + 3.5, 9, 9));
            if (!string.IsNullOrWhiteSpace(model.MaladeLienRang))
            {
                DrawCentered(gfx, model.MaladeLienRang, tableFont, new XRect(cell.X + cell.Width - 14, cell.Y + 3.5, 12, 9));
            }
        }

        DrawLeft(gfx, model.MaladeFirstName, fieldFont, MaladePrenomX, MaladePrenomBaselineY);
        DrawLeft(gfx, model.MaladeLastName, fieldFont, MaladeNomX, MaladeNomBaselineY);
        DrawLeft(gfx, model.MaladeDateOfBirth, fieldFont, MaladeNaissanceX, MaladeNaissanceBaselineY);
        DrawLeft(gfx, model.MaladePhone, fieldFont, MaladeTelX, MaladeTelBaselineY);
    }

    private static void StampActs(PdfPage page, IReadOnlyList<Bs1Act> acts, ActTable table, string doctorCodeProfessionnel)
    {
        if (acts.Count == 0)
        {
            return;
        }

        using var gfx = XGraphics.FromPdfPage(page, XGraphicsPdfPageOptions.Append);

        var tableFont = TableFont; // built once; reused for any cell whose text already fits its column.

        // Return the shared 8pt font when the text fits the column, else a smaller font shrunk to fit
        // (down to a readable floor) so no cell overflows into the next column.
        XFont Fit(string? text, double maxWidth)
        {
            if (string.IsNullOrEmpty(text) || gfx.MeasureString(text, tableFont).Width <= maxWidth)
            {
                return tableFont;
            }

            var size = tableFont.Size;
            while (size > TableFontMinSize
                && gfx.MeasureString(text, new XFont(FontFamily, size, XFontStyleEx.Regular)).Width > maxWidth)
            {
                size -= 0.5;
            }

            return new XFont(FontFamily, size, XFontStyleEx.Regular);
        }

        for (var row = 0; row < acts.Count && row < table.Rows; row++)
        {
            var act = acts[row];
            var baselineY = table.FirstRowTopY + row * table.RowHeight + ActRowBaselineOffsetY;

            DrawLeft(gfx, act.Date, Fit(act.Date, ActColDateWidth), ActColDateX, baselineY);
            DrawLeft(gfx, act.Teeth, Fit(act.Teeth, ActColDentWidth), ActColDentX, baselineY);
            DrawLeft(gfx, act.CodeActe, Fit(act.CodeActe, table.CodeActeWidth), table.CodeActeX, baselineY);
            DrawLeft(gfx, act.Cotation, Fit(act.Cotation, table.CotationWidth), ActColCotationX, baselineY);
            DrawRight(gfx, act.Honoraires, Fit(act.Honoraires, table.HonorairesWidth), ActColHonorairesRightX, baselineY);
            DrawLeft(gfx, doctorCodeProfessionnel, Fit(doctorCodeProfessionnel, table.CodeProfWidth), ActColCodeProfX, baselineY);
        }
    }


    private static void DrawLeft(XGraphics gfx, string? text, XFont font, double x, double baselineY)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return;
        }

        gfx.DrawString(text, font, XBrushes.Black, new XPoint(x, baselineY), XStringFormats.BaseLineLeft);
    }

    private static void DrawRight(XGraphics gfx, string? text, XFont font, double rightX, double baselineY)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return;
        }

        gfx.DrawString(text, font, XBrushes.Black, new XPoint(rightX, baselineY), XStringFormats.BaseLineRight);
    }

    private static void DrawCentered(XGraphics gfx, string? text, XFont font, XRect box)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return;
        }

        gfx.DrawString(text, font, XBrushes.Black, box, XStringFormats.Center);
    }

    // Parsed, display-ready view of the bulletin content — decouples coordinate stamping from the
    // loosely-typed Content dictionary the frontend/editor fills.
    private sealed class Bs1Model
    {
        public string IdentifiantUnique { get; private init; } = string.Empty;
        public string Regime { get; private init; } = string.Empty;
        public string AssureFirstName { get; private init; } = string.Empty;
        public string AssureLastName { get; private init; } = string.Empty;
        public string AssureAddress { get; private init; } = string.Empty;
        public string AssurePostalCode { get; private init; } = string.Empty;
        public string MaladeLien { get; private init; } = string.Empty;
        public string MaladeLienRang { get; private init; } = string.Empty;
        public string MaladeFirstName { get; private init; } = string.Empty;
        public string MaladeLastName { get; private init; } = string.Empty;
        public string MaladeDateOfBirth { get; private init; } = string.Empty;
        public string MaladePhone { get; private init; } = string.Empty;
        public string DoctorCodeProfessionnel { get; private init; } = string.Empty;
        public IReadOnlyList<Bs1Act> Acts { get; private init; } = new List<Bs1Act>();

        // True when the "acts" content was present but could not be parsed, so the form renders with no
        // acts — surfaced by the renderer as a Warning rather than silently swallowed.
        public bool ActsMalformed { get; private init; }

        public static Bs1Model From(MedicalDocumentPdfData data)
        {
            string Get(string key) => data.Content.TryGetValue(key, out var value) ? value?.Trim() ?? string.Empty : string.Empty;

            var (fallbackFirst, fallbackLast) = SplitName(data.PatientName);
            var maladeFirst = Get("maladeFirstName");
            var maladeLast = Get("maladeLastName");
            var acts = ParseActs(Get("acts"), out var actsMalformed);

            return new Bs1Model
            {
                // The IDU is combed one digit per fixed cell, so strip any spaces/dashes/letters the
                // free-text field may contain — otherwise a non-digit shifts every following digit.
                IdentifiantUnique = OnlyDigits(Get("identifiantUnique")),
                Regime = Get("regime"),
                AssureFirstName = Get("assureFirstName"),
                AssureLastName = Get("assureLastName"),
                AssureAddress = Get("assureAddress"),
                AssurePostalCode = Get("assurePostalCode"),
                MaladeLien = Get("maladeLien"),
                MaladeLienRang = Get("maladeLienRang"),
                MaladeFirstName = string.IsNullOrWhiteSpace(maladeFirst) ? fallbackFirst : maladeFirst,
                MaladeLastName = string.IsNullOrWhiteSpace(maladeLast) ? fallbackLast : maladeLast,
                // The malade's date of birth — carried in the content (persisted in ContentJson) so both the
                // browser-download and the background-job PDF paths get the real DOB. Falls back to the
                // legacy PatientAge field only for documents saved before the DOB was added to the content.
                MaladeDateOfBirth = Get("patientDateOfBirth") is { Length: > 0 } dob
                    ? dob
                    : data.PatientAge?.Trim() ?? string.Empty,
                MaladePhone = Get("patientPhone"),
                DoctorCodeProfessionnel = Get("doctorCodeProfessionnel"),
                Acts = acts,
                ActsMalformed = actsMalformed,
            };
        }

        private static string OnlyDigits(string value)
            => string.IsNullOrEmpty(value) ? value : new string(value.Where(char.IsDigit).ToArray());

        private static (string First, string Last) SplitName(string? fullName)
        {
            if (string.IsNullOrWhiteSpace(fullName))
            {
                return (string.Empty, string.Empty);
            }

            var trimmed = fullName.Trim();
            var firstSpace = trimmed.IndexOf(' ');
            return firstSpace < 0
                ? (trimmed, string.Empty)
                : (trimmed[..firstSpace], trimmed[(firstSpace + 1)..].Trim());
        }

        private static IReadOnlyList<Bs1Act> ParseActs(string actsJson, out bool malformed)
        {
            malformed = false;
            if (string.IsNullOrWhiteSpace(actsJson))
            {
                return new List<Bs1Act>();
            }

            try
            {
                using var parsed = JsonDocument.Parse(actsJson);
                if (parsed.RootElement.ValueKind != JsonValueKind.Array)
                {
                    malformed = true;
                    return new List<Bs1Act>();
                }

                // Oldest first on the paper whatever the saved order; an undated row goes last.
                return parsed.RootElement.EnumerateArray()
                    .Select(Bs1Act.From)
                    .OrderBy(a => a.SortDate ?? DateTime.MaxValue)
                    .ToList();
            }
            catch (JsonException)
            {
                // Malformed acts JSON — render the form without acts rather than failing generation.
                malformed = true;
                return new List<Bs1Act>();
            }
        }
    }

    private sealed class Bs1Act
    {
        public string Date { get; private init; } = string.Empty;
        public string Teeth { get; private init; } = string.Empty;
        public string CodeActe { get; private init; } = string.Empty;
        public string Cotation { get; private init; } = string.Empty;
        public string Honoraires { get; private init; } = string.Empty;
        public DateTime? SortDate { get; private init; }

        // Saved by the editor from the act's STMDLP section, so a printed bulletin stays as it was saved.
        public bool Prothese { get; private init; }

        public static Bs1Act From(JsonElement element)
        {
            string Get(string prop) => element.TryGetProperty(prop, out var value)
                ? (value.ValueKind == JsonValueKind.String ? value.GetString() ?? string.Empty : value.ToString())
                : string.Empty;

            return new Bs1Act
            {
                Date = FormatDate(Get("date")),
                SortDate = ParseDate(Get("date")),
                Teeth = Get("teeth").Trim(),
                CodeActe = Get("codeActe").Trim(),
                Cotation = Get("cotation").Trim(),
                Honoraires = FormatHonoraires(Get("honoraires")),
                Prothese = element.TryGetProperty("prothese", out var prothese)
                    && (prothese.ValueKind == JsonValueKind.True
                        || (prothese.ValueKind == JsonValueKind.String
                            && string.Equals(prothese.GetString(), "true", StringComparison.OrdinalIgnoreCase))),
            };
        }

        private static DateTime? ParseDate(string raw)
            => DateTime.TryParse(raw.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.None, out var date) ? date : null;

        // Acts come from the editor as ISO "yyyy-MM-dd"; the form shows French "dd/MM/yyyy".
        private static string FormatDate(string raw)
        {
            var value = raw.Trim();
            if (string.IsNullOrEmpty(value))
            {
                return string.Empty;
            }

            return DateTime.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.None, out var date)
                ? date.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture)
                : value;
        }

        /// <summary>
        /// How a dinar amount is written on the printed form: fr-TN convention — three decimals (millimes),
        /// a <b>decimal comma</b>, no grouping, no currency symbol.
        /// </summary>
        /// <remarks>
        /// ⚠️ Built explicitly rather than taken from <c>CultureInfo.GetCultureInfo("fr-TN")</c>: a server
        /// running .NET in globalization-invariant mode (a container, a trimmed publish) resolves every named
        /// culture to the invariant one and would silently print a period again — the exact defect this fixes,
        /// only harder to reproduce. It also pins the group separator to empty, so the fr-TN non-breaking space
        /// can never reach the narrow honoraires column: <c>"0.000"</c> asks for no grouping today, but a future
        /// four-digit amount must not acquire a separator the <c>Fit</c> shrink cannot anticipate. That keeps the
        /// column width a comma-for-period swap, which is the one substitution the calibration tolerates.
        /// </remarks>
        private static readonly NumberFormatInfo FormFormat = new()
        {
            NumberDecimalSeparator = ",",
            NumberGroupSeparator = string.Empty,
            NumberNegativePattern = 1,
        };

        // AC-3: TND with 3 decimals (millimes), no currency symbol, consistent with the recorded cost.
        // K8: the separator is the product's, not the invariant culture's — `30.000` with a period was being
        // printed on a CNAM document, while the editor's own on-screen figure two panes away used `formatDT`
        // and showed `30,000 DT`. The millime precision was right; the separator was the one thing on the
        // *paper* that disagreed with every other number the software prints.
        private static string FormatHonoraires(string raw)
        {
            var value = raw.Trim();
            if (string.IsNullOrEmpty(value))
            {
                return string.Empty;
            }

            // Tunisian/French entry uses ',' as the DECIMAL separator (e.g. "12,000" = 12.000 TND). Parsing
            // with NumberStyles.Any treated ',' as a THOUSANDS separator (→ 12000), overstating the amount
            // ~1000×. Normalize ',' to '.' and parse WITHOUT AllowThousands, so both hand-typed "12,000" and
            // the prefill's dot form "12.000" yield 12.000. Unparseable input is passed through unchanged.
            var normalized = value.Replace(',', '.');
            const NumberStyles styles = NumberStyles.AllowLeadingWhite | NumberStyles.AllowTrailingWhite
                | NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint;

            // ⚠️ Parse with InvariantCulture (the input was just normalized to a '.' decimal point) but FORMAT
            // with `FormFormat` — the two cultures are deliberately different, and using InvariantCulture on the
            // way out is exactly the K8 defect: it prints `30.000` with a period on a CNAM document.
            return decimal.TryParse(normalized, styles, CultureInfo.InvariantCulture, out var amount)
                ? amount.ToString("0.000", FormFormat)
                : value;
        }
    }
}
