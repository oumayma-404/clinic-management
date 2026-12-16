using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Services;
using ClinicManagement.Domain.ValueObjects;
using Xunit;

namespace ClinicManagement.UnitTests.Domain;

/// <summary>« Traitement de canal » reaches the chart only once a tooth's canals are closed; with no canal listed, the « non terminé » tick decides; with no record at all, a legacy act charts as before.</summary>
public class EndoChartingTests
{
    private static EndoTooth Tooth(int tooth, params EndoCanalState[] states) => new(
        tooth, PulpDiagnosis.Necrose, null, null,
        states.Select((s, i) => new EndoCanal($"C{i + 1}", 20m, null, null, null, null, s)).ToList());

    private static EndoRecord Endo(params EndoTooth[] teeth) => new(teeth, null);

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void With_No_Endo_Record_A_Legacy_Act_Charts_As_It_Always_Did(bool unfinished)
    {
        Assert.True(EndoCharting.ChartsCanalTreatment(null, 36, unfinished));
    }

    [Theory]
    [InlineData(false, true)]
    [InlineData(true, false)]
    public void A_Tooth_With_A_Diagnosis_And_No_Canal_Falls_Back_To_The_Tick(bool unfinished, bool charts)
    {
        Assert.Equal(charts, EndoCharting.ChartsCanalTreatment(Endo(Tooth(36)), 36, unfinished));
    }

    [Fact]
    public void Every_Canal_Bouche_Charts()
    {
        var endo = Endo(Tooth(36, EndoCanalState.Bouche, EndoCanalState.Bouche, EndoCanalState.Bouche));

        Assert.True(EndoCharting.ChartsCanalTreatment(endo, 36, actIsUnfinished: false));
    }

    [Fact]
    public void Bouche_Beside_Non_Accessible_Charts()
    {
        var endo = Endo(Tooth(16, EndoCanalState.Bouche, EndoCanalState.NonAccessible));

        Assert.True(EndoCharting.ChartsCanalTreatment(endo, 16, actIsUnfinished: false));
    }

    [Fact]
    public void Non_Accessible_Alone_Charts_Nothing()
    {
        var endo = Endo(Tooth(16, EndoCanalState.NonAccessible, EndoCanalState.NonAccessible));

        Assert.False(EndoCharting.ChartsCanalTreatment(endo, 16, actIsUnfinished: false));
    }

    [Fact]
    public void One_Canal_Still_En_Cours_Charts_Nothing()
    {
        var endo = Endo(Tooth(36, EndoCanalState.Bouche, EndoCanalState.Bouche, EndoCanalState.EnCours));

        Assert.False(EndoCharting.ChartsCanalTreatment(endo, 36, actIsUnfinished: false));
    }

    [Fact]
    public void Listed_Canals_Outrank_The_Unfinished_Tick()
    {
        Assert.True(EndoCharting.ChartsCanalTreatment(Endo(Tooth(36, EndoCanalState.Bouche)), 36, actIsUnfinished: true));
        Assert.False(EndoCharting.ChartsCanalTreatment(Endo(Tooth(36, EndoCanalState.EnCours)), 36, actIsUnfinished: false));
    }

    [Fact]
    public void A_Two_Tooth_Act_Charts_Only_The_Tooth_Whose_Canals_Are_Closed()
    {
        var endo = Endo(Tooth(36, EndoCanalState.Bouche), Tooth(46, EndoCanalState.EnCours));

        Assert.True(EndoCharting.ChartsCanalTreatment(endo, 36, actIsUnfinished: false));
        Assert.False(EndoCharting.ChartsCanalTreatment(endo, 46, actIsUnfinished: false));
    }

    [Theory]
    [InlineData(false, true)]
    [InlineData(true, false)]
    public void A_Tooth_The_Record_Does_Not_Name_Falls_Back_To_The_Tick(bool unfinished, bool charts)
    {
        var endo = Endo(Tooth(36, EndoCanalState.EnCours));

        Assert.Equal(charts, EndoCharting.ChartsCanalTreatment(endo, 46, unfinished));
    }

    [Theory]
    [InlineData(EndoCanalState.EnCours, false)]
    [InlineData(EndoCanalState.Bouche, true)]
    [InlineData(EndoCanalState.NonAccessible, true)]
    public void IsClosed_Answers_For_Each_Canal_State(EndoCanalState state, bool closed)
    {
        Assert.Equal(closed, EndoCharting.IsClosed(new EndoCanal("MV", null, null, null, null, null, state)));
    }
}
