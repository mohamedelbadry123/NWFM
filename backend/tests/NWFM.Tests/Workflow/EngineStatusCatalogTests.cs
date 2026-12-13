using FluentAssertions;
using global::Workflow.Application.Workspace;
using global::Workflow.Domain.Enums;

namespace NWFM.Tests.Modules.Workflow;

public class EngineStatusCatalogTests
{
    private static IEnumerable<EngineStatusInfo> Work => EngineStatusCatalog.All.Where(s => s.Family == EngineStatusFamily.Work);

    [Fact]
    public void Every_instance_and_work_item_status_has_an_entry()
    {
        var codes = Work.Select(s => s.Code).ToHashSet();
        foreach (var name in Enum.GetNames<WorkflowInstanceStatus>().Concat(Enum.GetNames<WorkItemStatus>()))
            codes.Should().Contain(name);
    }

    [Fact]
    public void Codes_are_unique_within_a_family_and_labelled_in_both_languages()
    {
        EngineStatusCatalog.All.GroupBy(s => (s.Family, s.Code)).Should().OnlyContain(g => g.Count() == 1);
        EngineStatusCatalog.All.Should().OnlyContain(s => s.NameEn != "" && s.NameAr != "" && s.Tone != "");
    }

    [Fact]
    public void Open_tasks_are_those_waiting_for_a_person_and_terminal_ones_are_never_open()
    {
        Work.Where(s => s.IsOpen).Select(s => s.Code).Should().BeEquivalentTo("Pending", "Claimed");
        Work.Where(s => s.IsOpen).Should().OnlyContain(s => !s.IsTerminal);
        Work.Where(s => s.IsSuccess).Select(s => s.Code).Should().BeEquivalentTo("Completed");
    }
}
