-- GL.iNet OUI RPC. Only fixed commands reach the shell.
local cjson = require "cjson"
local M = {}

local function run_dish(command)
    local handle = io.popen("/usr/bin/starlink-dish " .. command .. " 2>&1")
    if not handle then
        return { available = false, success = false, error = "Cannot start starlink-dish" }
    end
    local output = handle:read("*a") or ""
    handle:close()
    local ok, data = pcall(cjson.decode, output)
    if not ok or type(data) ~= "table" then
        return { available = false, success = false, error = "Invalid response from starlink-dish" }
    end
    return data
end

function M.dish(args)
    return run_dish("dish")
end

function M.history(args)
    return run_dish("history")
end

function M.obstruction_map(args)
    return run_dish("obstruction-map")
end

function M.reboot_dish(args)
    return run_dish("reboot")
end

return M
