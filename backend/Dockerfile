FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY . .
RUN dotnet publish src/NWFM.Api/NWFM.Api.csproj -c Release -o /app/api \
    && dotnet publish src/NWFM.Operations.Api/NWFM.Operations.Api.csproj -c Release -o /app/operations

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
WORKDIR /app
RUN mkdir -p /var/nwfm/media /home/app/.aspnet/DataProtection-Keys \
    && chown -R "$APP_UID:$APP_UID" /var/nwfm /home/app/.aspnet
ENV HOME=/home/app
ENV ASPNETCORE_URLS=http://+:8080
USER $APP_UID
EXPOSE 8080

# The operations team's API: build with `--target operations`.
FROM runtime AS operations
COPY --from=build /app/operations .
ENTRYPOINT ["dotnet", "NWFM.Operations.Api.dll"]

# The management API, and the default target.
FROM runtime AS api
COPY --from=build /app/api .
ENTRYPOINT ["dotnet", "NWFM.Api.dll"]
