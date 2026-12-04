@AGENTS.md

# Database access (DataGrip MCP)

- When a task needs the real schema or data of the local NWFM database (inspecting tables, checking rows, debugging a data issue), use the `datagrip` MCP server instead of guessing from the code.
- Use the `NWFM@localhost` connection, database `NWFM` (SQL Server). Pass `projectPath` for the open DataGrip project; if a call fails without it, the error lists the open projects.
- Read only by default. Ask before any statement that changes data or schema.
- Do not touch the other connections in that DataGrip project unless asked.
- This is not a test database: tests still use disposable test databases only.
- If the server or its tools are unavailable, say so. DataGrip must be open with its MCP server enabled (`http://127.0.0.1:64342/stream`), and may prompt for approval there.
