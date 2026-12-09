using NWFM.Shared.Constants;

namespace NWFM.Operations.Api.Hosting;

public static class OperationsPolicies
{
    /// <summary>Using the operations application at all: following instances or working their tasks.</summary>
    public const string Operators = NwfmPolicies.AnyPrefix + NwfmPolicies.ViewInstances + "," + NwfmPolicies.ClaimTasks;
}
