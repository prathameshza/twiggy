"""Twiggy MCP server (mcp 2.4.x) — built out on Day 1.

Verified against the installed mcp 2.4.0:
- FastMCP was renamed to MCPServer in mcp 2.x:
      from mcp.server import MCPServer
      mcp = MCPServer("Twiggy Genie")
- stateless_http / json_response are kwargs of streamable_http_app(),
  NOT of the MCPServer(...) constructor (constructor raises TypeError):
      app = mcp.streamable_http_app(stateless_http=True, json_response=True)
- get_context() was removed in v2; annotate a tool parameter with
  Context instead: from mcp.server.mcpserver.context import Context
"""
