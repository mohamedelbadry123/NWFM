using Auth.Application.Common.Interfaces;
using Auth.Application.Constants;
using Auth.Application.Lookups.Queries;
using Auth.Domain.Entities.Lookups;
using MediatR;
using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Caching;
using NWFM.Shared.Constants;
using NWFM.Shared.Exceptions;
using NWFM.Shared.Integration.Forms;
using NWFM.Shared.Results;

namespace Auth.Application.Lookups.Commands.UpdateLookup;

public sealed class UpdateLookupCommandHandler(IAuthDbContext context, ICacheService cache, IFormSchemaChecks? schemaChecks = null)
    : IRequestHandler<UpdateLookupCommand, Result<LookupItemDto>>
{
    public async Task<Result<LookupItemDto>> Handle(UpdateLookupCommand request, CancellationToken ct)
    {
        try
        {
            var type = request.LookupType.Trim();
            if (!await LookupParentValidator.IsValidAsync(context, type, request.ParentCode, ct))
                return Result<LookupItemDto>.Failure(new Error("Auth.LookupParentInvalid", "Select an active parent lookup."));
            Result<LookupItemDto> updated = type switch
            {
                _ when WorkflowStatusLookup.Supports(type) => await UpdateWorkflowStatus(type, request, ct),
                "Department" => await UpdateDepartment(request, ct),
                "FieldActivityType" => await UpdateFieldActivityType(request, ct),
                "ActivitySource" => await UpdateActivitySource(request, ct),
                "Cluster" => await UpdateCluster(request, ct),
                "Cbu" => await UpdateCbu(request, ct),
                "Branch" => await UpdateBranch(request, ct),
                "OperationArea" => await UpdateOperationArea(request, ct),
                _ => Result<LookupItemDto>.Failure(AuthErrors.LookupUnknownType(type))
            };

            if (updated.IsFailure)
                return updated;

            await context.SaveChangesAsync(ct);

            // Scopes are expanded through the org hierarchy, so a changed unit must not be read from the old one.
            await cache.RemoveAsync(CacheKeys.Lookups.OrgHierarchy, ct);
            return updated;
        }
        catch (DomainException ex)
        {
            return Result<LookupItemDto>.Failure(new Error("Auth.LookupInvalid", ex.Message));
        }
    }

    private async Task<Result<LookupItemDto>> UpdateDepartment(UpdateLookupCommand request, CancellationToken ct)
    {
        var entity = await context.Departments.FirstOrDefaultAsync(x => x.Id == request.Id, ct);
        if (entity is null) return Result<LookupItemDto>.Failure(AuthErrors.LookupNotFound);
        entity.Update(request.NameEn, request.NameAr);
        return Map(entity.Id, entity.Code, entity.NameEn, entity.NameAr, entity.IsActive, null);
    }

    private async Task<Result<LookupItemDto>> UpdateCluster(UpdateLookupCommand request, CancellationToken ct)
    {
        var entity = await context.Clusters.FirstOrDefaultAsync(x => x.Id == request.Id, ct);
        if (entity is null) return Result<LookupItemDto>.Failure(AuthErrors.LookupNotFound);
        entity.Update(request.NameEn, request.NameAr);
        return Map(entity.Id, entity.Code, entity.NameEn, entity.NameAr, entity.IsActive, null);
    }

    private async Task<Result<LookupItemDto>> UpdateCbu(UpdateLookupCommand request, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request.ParentCode))
            return Result<LookupItemDto>.Failure(AuthErrors.LookupParentRequired);
        var entity = await context.Cbus.FirstOrDefaultAsync(x => x.Id == request.Id, ct);
        if (entity is null) return Result<LookupItemDto>.Failure(AuthErrors.LookupNotFound);
        entity.Update(request.NameEn, request.NameAr, request.ParentCode);
        return Map(entity.Id, entity.Code, entity.NameEn, entity.NameAr, entity.IsActive, entity.ClusterCode);
    }

    private async Task<Result<LookupItemDto>> UpdateBranch(UpdateLookupCommand request, CancellationToken ct)
    {
        var entity = await context.Branches.FirstOrDefaultAsync(x => x.Id == request.Id, ct);
        if (entity is null) return Result<LookupItemDto>.Failure(AuthErrors.LookupNotFound);
        entity.Update(request.NameEn, request.NameAr, request.ParentCode);
        return Map(entity.Id, entity.Code, entity.NameEn, entity.NameAr, entity.IsActive, entity.CbuCode);
    }

    private async Task<Result<LookupItemDto>> UpdateOperationArea(UpdateLookupCommand request, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request.ParentCode))
            return Result<LookupItemDto>.Failure(AuthErrors.LookupParentRequired);
        var entity = await context.OperationAreas.FirstOrDefaultAsync(x => x.Id == request.Id, ct);
        if (entity is null) return Result<LookupItemDto>.Failure(AuthErrors.LookupNotFound);
        entity.Update(request.NameEn, request.NameAr, request.ParentCode);
        return Map(entity.Id, entity.Code, entity.NameEn, entity.NameAr, entity.IsActive, entity.CbuCode);
    }

    private static LookupItemDto Map(Guid id, string code, string nameEn, string nameAr, bool isActive, string? parent) =>
        new() { Id = id, Code = code, NameEn = nameEn, NameAr = nameAr, IsActive = isActive, ParentCode = parent };

    private async Task<Result<LookupItemDto>> UpdateFieldActivityType(UpdateLookupCommand request, CancellationToken ct)
    {
        var entity = await context.FieldActivityTypes.Include(x => x.Sources).FirstOrDefaultAsync(x => x.Id == request.Id, ct);
        if (entity is null) return Result<LookupItemDto>.Failure(AuthErrors.LookupNotFound);
        var current = entity.Sources.Select(s => s.SourceCode).ToList();
        if (await ActivityLookups.ValidateSourcesAsync(context, request.SourceCodes, current, ct) is { } error)
            return Result<LookupItemDto>.Failure(error);
        if (ActivityLookups.CheckParametersSchema(schemaChecks, request.ParametersSchemaJson) is { } schemaError)
            return Result<LookupItemDto>.Failure(schemaError);
        entity.Update(request.NameEn, request.NameAr, request.SourceCodes!);
        entity.SetParametersSchema(request.ParametersSchemaJson);
        return ActivityLookups.Map(entity);
    }

    private async Task<Result<LookupItemDto>> UpdateActivitySource(UpdateLookupCommand request, CancellationToken ct)
    {
        var entity = await context.ActivitySources.FirstOrDefaultAsync(x => x.Id == request.Id, ct);
        if (entity is null) return Result<LookupItemDto>.Failure(AuthErrors.LookupNotFound);
        entity.Update(request.NameEn, request.NameAr, request.Kind ?? "", request.Url);
        return ActivityLookups.Map(entity);
    }

    private async Task<Result<LookupItemDto>> UpdateWorkflowStatus(string category, UpdateLookupCommand request, CancellationToken ct)
    {
        var entity = await context.WorkflowStatuses.SingleOrDefaultAsync(x => x.Category == category && x.Id == request.Id, ct);
        if (entity is null) return Result<LookupItemDto>.Failure(AuthErrors.LookupNotFound);
        entity.Update(request.NameEn, request.NameAr);
        return Map(entity.Id, entity.Code, entity.NameEn, entity.NameAr, entity.IsActive, null);
    }
}
