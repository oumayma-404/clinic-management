using ClinicManagement.Domain.Common;

namespace ClinicManagement.Application.Features.Patients.FicheReading;

/// <summary>What a piece of text says about teeth: the FDI numbers, the faces (M O D V L), the pontiques.</summary>
public sealed record ToothReading(IReadOnlyList<int> Teeth, string? Surfaces, IReadOnlyList<int> PonticTeeth);

/// <summary>
/// Teeth and faces out of the doctor's words: « 36 », « 14 15 et 16 », « de 13 à 23 », « la première molaire en bas
/// à droite », « MOD », « pontique 15 ».
///
/// <para>⚠️ A number is a tooth only when nothing around it says otherwise: « 1 g », « 3 fois », « 15 jours »,
/// « payé 40 », « le 15/12 » are never teeth. A dose read as a tooth would put an act on the wrong tooth.</para>
/// <para>⚠️ A tooth named in words needs its arch AND its side; « la molaire du bas » is three teeth, so none.</para>
/// <para>⚠️ A range runs in ARCH order: « 13 à 23 » crosses the midline as 13 12 11 21 22 23, never 13…23.</para>
/// </summary>
public static class ToothTextParser
{
    internal enum ToothItemKind { Tooth, Face, Pontic }

    /// <summary>One thing found, at the local position of its first token.</summary>
    internal sealed record ToothItem(ToothItemKind Kind, int Position, IReadOnlyList<int> Teeth, string Faces);

    private static readonly int[][] Arches =
    {
        new[] { 18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28 },
        new[] { 48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38 },
        new[] { 55, 54, 53, 52, 51, 61, 62, 63, 64, 65 },
        new[] { 85, 84, 83, 82, 81, 71, 72, 73, 74, 75 },
    };

    private const string FaceOrder = "MODVL";

    private static readonly Dictionary<string, char> FaceWords = new(StringComparer.Ordinal)
    {
        ["mesiale"] = 'M', ["mesial"] = 'M', ["occlusale"] = 'O', ["occlusal"] = 'O', ["distale"] = 'D',
        ["distal"] = 'D', ["vestibulaire"] = 'V', ["vestibulaires"] = 'V', ["linguale"] = 'L', ["lingual"] = 'L',
        ["palatine"] = 'L', ["palatin"] = 'L', ["palatale"] = 'L', ["palatal"] = 'L',

        // « mésio-occlusale », « disto-vestibulaire »: the first half of a compound face.
        ["mesio"] = 'M', ["disto"] = 'D', ["occluso"] = 'O', ["vestibulo"] = 'V', ["linguo"] = 'L', ["palato"] = 'L',
    };

    private static readonly HashSet<string> PonticWords = new(StringComparer.Ordinal)
    {
        "pontique", "pontiques", "intermediaire", "intermediaires", "inter",
    };

    private static readonly HashSet<string> RangeWords = new(StringComparer.Ordinal) { "a", "au", "jusqu" };

    /// <summary>Short words made of face letters that are something else: « PM » (prémolaire), « post-op ».</summary>
    private static readonly HashSet<string> NotFaces = new(StringComparer.Ordinal) { "pm", "dm", "md", "op", "ml", "dl" };

    /// <summary>Words before a number that make it a duration, an age or a count, never a tooth.</summary>
    private static readonly HashSet<string> NotToothBefore = new(StringComparer.Ordinal)
    {
        "x", "dans", "pendant", "pdt", "durant", "qsp", "age", "agee", "toutes", "tous", "les",
    };

    // ── words for a tooth said in words ─────────────────────────────────────────────────────────────────────
    private static readonly Dictionary<string, int> FixedTypes = new(StringComparer.Ordinal)
    {
        ["centrale"] = 1, ["central"] = 1, ["laterale"] = 2, ["lateral"] = 2, ["canine"] = 3, ["sagesse"] = 8,
    };

    private static readonly Dictionary<string, int> OrdinalWords = new(StringComparer.Ordinal)
    {
        ["premiere"] = 1, ["premier"] = 1, ["deuxieme"] = 2, ["seconde"] = 2, ["second"] = 2, ["troisieme"] = 3,
    };

    private static readonly HashSet<string> UpperWords = new(StringComparer.Ordinal)
    {
        "haut", "superieure", "superieur", "sup", "maxillaire", "maxillaires",
    };

    private static readonly HashSet<string> LowerWords = new(StringComparer.Ordinal)
    {
        "bas", "inferieure", "inferieur", "inf", "mandibulaire", "mandibulaires", "mandibule",
    };

    private static readonly HashSet<string> RightWords = new(StringComparer.Ordinal) { "droite", "droit", "dte" };
    private static readonly HashSet<string> LeftWords = new(StringComparer.Ordinal) { "gauche", "gche" };

    /// <summary>Every word this parser reads, so the act matcher never reads one of them as a slip.</summary>
    internal static IReadOnlyCollection<string> AnatomyWords { get; } = FaceWords.Keys
        .Concat(PonticWords).Concat(FixedTypes.Keys).Concat(OrdinalWords.Keys).Concat(UpperWords)
        .Concat(LowerWords).Concat(RightWords).Concat(LeftWords)
        .Concat(new[] { "molaire", "molaires", "premolaire", "premolaires", "incisive", "incisives" })
        .ToArray();

    /// <summary>Reads a whole text — the entry point the tests use.</summary>
    public static ToothReading Parse(string text)
    {
        var tokens = FicheText.Tokenize(text);
        var consumed = new bool[tokens.Count];
        var items = Scan(tokens, consumed);

        var teeth = items.Where(i => i.Kind != ToothItemKind.Face).SelectMany(i => i.Teeth).Distinct().Order().ToList();
        var pontics = items.Where(i => i.Kind == ToothItemKind.Pontic).SelectMany(i => i.Teeth).Distinct().Order().ToList();
        var faces = MergeFaces(items.Where(i => i.Kind == ToothItemKind.Face).Select(i => i.Faces));
        return new ToothReading(teeth, faces, pontics);
    }

    /// <summary>
    /// Finds every tooth, face and pontique of a clause and marks their tokens consumed. Faces in lower case
    /// (« mod ») count only beside a tooth, since short lower-case words are too often something else.
    /// </summary>
    internal static List<ToothItem> Scan(IReadOnlyList<FicheToken> t, bool[] consumed)
    {
        var items = new List<ToothItem>();
        ReadNamedTeeth(t, consumed, items);
        ReadNumbers(t, consumed, items);
        ReadFaces(t, consumed, items);
        ReadPontics(t, consumed, items);
        items.Sort((a, b) => a.Position.CompareTo(b.Position));
        return items;
    }

    internal static string? MergeFaces(IEnumerable<string> faces)
    {
        var set = new HashSet<char>(faces.SelectMany(f => f));
        var ordered = new string(FaceOrder.Where(set.Contains).ToArray());
        return ordered.Length == 0 ? null : ordered;
    }

    /// <summary>Whether the number at <paramref name="at"/> can be a tooth, judged by its neighbours only.</summary>
    internal static bool IsToothNumber(IReadOnlyList<FicheToken> t, int at)
    {
        var token = t[at];
        if (!token.IsNumber || token.Value <= 0 || !FdiTooth.IsValid(token.Value))
        {
            return false;
        }

        if (at + 1 < t.Count)
        {
            var next = t[at + 1];
            if (next.IsWord && FicheLexicon.UnitWords.Contains(next.Text)
                && !(FicheLexicon.Elisions.Contains(next.Text) && at + 2 < t.Count && t[at + 2].Is("'")))
            {
                return false;
            }

            if (next.IsPunct && next.Text is "%" or "°" or "h")
            {
                return false;
            }

            // « 15/12 » is a date; « 11/21 » is two teeth.
            if (next.Is("/") && at + 2 < t.Count && t[at + 2].IsNumber && t[at + 2].Value is >= 1 and <= 12)
            {
                return false;
            }
        }

        if (at >= 1)
        {
            var previous = t[at - 1];
            if (previous.IsWord && (NotToothBefore.Contains(previous.Text) || IsMoneyWord(previous.Text)))
            {
                return false;
            }

            if (previous.Is("/") && at >= 2 && t[at - 2].IsNumber && t[at - 2].Value is >= 1 and <= 31
                && token.Value <= 12)
            {
                return false;
            }
        }

        return true;
    }

    private static bool IsMoneyWord(string word) =>
        FicheLexicon.MoneyMarkers.Any(m => m.Length == 1 && m[0] == word);

    private static void ReadNumbers(IReadOnlyList<FicheToken> t, bool[] consumed, List<ToothItem> items)
    {
        for (var i = 0; i < t.Count; i++)
        {
            if (consumed[i] || !t[i].IsNumber)
            {
                continue;
            }

            // A range: « 14-16 », « 14 à 16 », « 13 au 23 », « jusqu'à » — its first end may be followed by the
            // range word itself, which is why the unit test runs on the far end only.
            var rangeEnd = RangeEndAfter(t, i);
            if (rangeEnd is { } end && t[i].Value > 0 && FdiTooth.IsValid(t[i].Value) && !PrecededByNotTooth(t, i))
            {
                var span = Range(t[i].Value, t[end].Value);
                items.Add(new ToothItem(ToothItemKind.Tooth, i, span, string.Empty));
                for (var k = i; k <= end; k++)
                {
                    consumed[k] = true;
                }

                i = end;
                continue;
            }

            // A continued range: « 36-37-38 » after « 36-37 ».
            if (i >= 2 && t[i - 1].Is("-") && t[i - 2].IsNumber && consumed[i - 2] && IsToothNumber(t, i)
                && FdiTooth.IsValid(t[i - 2].Value))
            {
                items.Add(new ToothItem(ToothItemKind.Tooth, i, Range(t[i - 2].Value, t[i].Value), string.Empty));
                consumed[i - 1] = true;
                consumed[i] = true;
                continue;
            }

            if (IsToothNumber(t, i))
            {
                items.Add(new ToothItem(ToothItemKind.Tooth, i, new[] { t[i].Value }, string.Empty));
                consumed[i] = true;
            }
        }
    }

    private static bool PrecededByNotTooth(IReadOnlyList<FicheToken> t, int at) =>
        at >= 1 && t[at - 1].IsWord && (NotToothBefore.Contains(t[at - 1].Text) || IsMoneyWord(t[at - 1].Text));

    /// <summary>The far end of a range starting at <paramref name="at"/>, or null.</summary>
    private static int? RangeEndAfter(IReadOnlyList<FicheToken> t, int at)
    {
        var cursor = at + 1;
        if (cursor >= t.Count)
        {
            return null;
        }

        if (t[cursor].Is("-"))
        {
            cursor++;
        }
        else if (t[cursor].IsWord && RangeWords.Contains(t[cursor].Text))
        {
            cursor++;
            // « jusqu'à » / « jusqu'au »
            if (t[cursor - 1].Is("jusqu"))
            {
                while (cursor < t.Count && (t[cursor].Is("'") || t[cursor].Is("a") || t[cursor].Is("au")))
                {
                    cursor++;
                }
            }

            // « de la 11 à la 13 »
            while (cursor < t.Count && (t[cursor].Is("la") || t[cursor].Is("le") || t[cursor].Is("l") || t[cursor].Is("'")))
            {
                cursor++;
            }
        }
        else
        {
            return null;
        }

        if (cursor < t.Count && IsToothNumber(t, cursor) && SameArch(t[at].Value, t[cursor].Value))
        {
            return cursor;
        }

        return null;
    }

    private static bool SameArch(int a, int b) => Arches.Any(arch => arch.Contains(a) && arch.Contains(b));

    /// <summary>The teeth from <paramref name="a"/> to <paramref name="b"/> along their arch, sorted.</summary>
    internal static IReadOnlyList<int> Range(int a, int b)
    {
        foreach (var arch in Arches)
        {
            var i = Array.IndexOf(arch, a);
            var j = Array.IndexOf(arch, b);
            if (i >= 0 && j >= 0)
            {
                var (from, to) = i <= j ? (i, j) : (j, i);
                return arch[from..(to + 1)].Order().ToArray();
            }
        }

        return new[] { a, b }.Where(FdiTooth.IsValid).Distinct().Order().ToArray();
    }

    private static void ReadFaces(IReadOnlyList<FicheToken> t, bool[] consumed, List<ToothItem> items)
    {
        for (var i = 0; i < t.Count; i++)
        {
            if (consumed[i] || !t[i].IsWord)
            {
                continue;
            }

            var word = t[i].Text;
            if (FaceWords.TryGetValue(word, out var face))
            {
                items.Add(new ToothItem(ToothItemKind.Face, i, Array.Empty<int>(), face.ToString()));
                consumed[i] = true;
                continue;
            }

            // « L'extraction », « D'abord »: an elided article is never a face.
            var elided = i + 1 < t.Count && t[i + 1].Is("'");
            var letters = elided || NotFaces.Contains(word) ? null : FaceLetters(word);
            if (letters is null)
            {
                continue;
            }

            // Upper case (« MOD », « V ») is a face wherever it stands; lower case only beside a tooth.
            var upper = t[i].AllUpper;
            var besideTooth = NearTooth(items, i);
            if (upper || (word.Length >= 2 && besideTooth && !FicheLexicon.UnitWords.Contains(word)))
            {
                items.Add(new ToothItem(ToothItemKind.Face, i, Array.Empty<int>(), letters));
                consumed[i] = true;
            }
        }
    }

    private static bool NearTooth(List<ToothItem> items, int at) =>
        items.Any(item => item.Kind == ToothItemKind.Tooth && Math.Abs(item.Position - at) <= 3);

    private static string? FaceLetters(string word)
    {
        if (word.Length is < 1 or > 5)
        {
            return null;
        }

        var seen = new HashSet<char>();
        foreach (var c in word)
        {
            var face = char.ToUpperInvariant(c) switch
            {
                'M' => 'M', 'O' => 'O', 'D' => 'D', 'V' => 'V', 'L' => 'L', 'P' => 'L', _ => '\0',
            };
            if (face == '\0' || !seen.Add(face))
            {
                return null;
            }
        }

        return new string(seen.ToArray());
    }

    private static void ReadPontics(IReadOnlyList<FicheToken> t, bool[] consumed, List<ToothItem> items)
    {
        for (var i = 0; i < t.Count; i++)
        {
            if (!t[i].IsWord || !PonticWords.Contains(t[i].Text))
            {
                continue;
            }

            consumed[i] = true;

            // « pontique 15 », « pontiques 15 et 16 »: the run of teeth that follows.
            var following = new List<int>();
            var cursor = i + 1;
            while (cursor < t.Count)
            {
                var item = items.FirstOrDefault(x => x.Kind == ToothItemKind.Tooth && x.Position == cursor);
                if (item is not null)
                {
                    following.Add(items.IndexOf(item));
                    cursor++;
                    continue;
                }

                if (t[cursor].IsPunct && t[cursor].Text is "," or "-" || (t[cursor].IsWord
                        && (t[cursor].Is("et") || FicheLexicon.StopWords.Contains(t[cursor].Text) || consumed[cursor])))
                {
                    cursor++;
                    continue;
                }

                break;
            }

            if (following.Count > 0)
            {
                foreach (var index in following)
                {
                    items[index] = items[index] with { Kind = ToothItemKind.Pontic };
                }

                continue;
            }

            // « 15 pontique », « 15 en pontique »: the tooth right before.
            var back = i - 1;
            while (back >= 0 && t[back].IsWord && t[back].Text is "en" or "comme")
            {
                back--;
            }

            var previous = items.FindIndex(x => x.Kind == ToothItemKind.Tooth && x.Position == back);
            if (previous >= 0)
            {
                items[previous] = items[previous] with { Kind = ToothItemKind.Pontic };
            }
        }
    }

    /// <summary>« la première molaire en bas à droite » → 46. Needs the type, the arch and the side.</summary>
    private static void ReadNamedTeeth(IReadOnlyList<FicheToken> t, bool[] consumed, List<ToothItem> items)
    {
        for (var i = 0; i < t.Count; i++)
        {
            if (consumed[i] || !t[i].IsWord)
            {
                continue;
            }

            var word = t[i].Text;
            int? position = null;
            var used = new List<int> { i };

            if (FixedTypes.TryGetValue(word, out var fixedPosition))
            {
                position = fixedPosition;
                // « dent de sagesse », « incisive centrale »
                if (word == "sagesse" && i >= 2 && t[i - 1].Is("de") && t[i - 2].Is("dent"))
                {
                    used.Add(i - 1);
                    used.Add(i - 2);
                }

                if (i >= 1 && t[i - 1].Is("incisive"))
                {
                    used.Add(i - 1);
                }
            }
            else if (word is "molaire" or "premolaire")
            {
                var ordinal = OrdinalBefore(t, i, used);
                position = (word, ordinal) switch
                {
                    ("premolaire", 1) => 4,
                    ("premolaire", 2) => 5,
                    ("molaire", 1) => 6,
                    ("molaire", 2) => 7,
                    ("molaire", 3) => 8,
                    _ => null,
                };
            }

            if (position is null)
            {
                continue;
            }

            bool? upper = null;
            bool? right = null;
            var limit = Math.Min(t.Count, i + 7);
            for (var k = i + 1; k < limit; k++)
            {
                if (!t[k].IsWord || consumed[k])
                {
                    break;
                }

                var w = t[k].Text;
                if (UpperWords.Contains(w) && upper is null)
                {
                    upper = true;
                    used.Add(k);
                }
                else if (LowerWords.Contains(w) && upper is null)
                {
                    upper = false;
                    used.Add(k);
                }
                else if (RightWords.Contains(w) && right is null)
                {
                    right = true;
                    used.Add(k);
                }
                else if (LeftWords.Contains(w) && right is null)
                {
                    right = false;
                    used.Add(k);
                }
                else if (!FicheLexicon.StopWords.Contains(w) && w is not "cote" and not "arcade")
                {
                    break;
                }
            }

            if (upper is null || right is null)
            {
                continue;
            }

            var quadrant = (upper.Value, right.Value) switch
            {
                (true, true) => 1,
                (true, false) => 2,
                (false, false) => 3,
                (false, true) => 4,
            };

            var first = used.Min();
            var last = used.Max();
            for (var k = first; k <= last; k++)
            {
                consumed[k] = true;
            }

            items.Add(new ToothItem(ToothItemKind.Tooth, first, new[] { quadrant * 10 + position.Value }, string.Empty));
        }
    }

    /// <summary>« première », « 1ère », « 2e » within two words before the tooth type.</summary>
    private static int? OrdinalBefore(IReadOnlyList<FicheToken> t, int typeAt, List<int> used)
    {
        for (var k = typeAt - 1; k >= Math.Max(0, typeAt - 3); k--)
        {
            if (t[k].IsWord && OrdinalWords.TryGetValue(t[k].Text, out var ordinal))
            {
                used.Add(k);
                return ordinal;
            }

            if (t[k].IsWord && FicheLexicon.OrdinalSuffixes.Contains(t[k].Text) && k >= 1 && t[k - 1].IsNumber
                && t[k - 1].Value is >= 1 and <= 3)
            {
                used.Add(k);
                used.Add(k - 1);
                return t[k - 1].Value;
            }

            if (!(t[k].IsWord && FicheLexicon.StopWords.Contains(t[k].Text)))
            {
                break;
            }
        }

        return null;
    }
}
