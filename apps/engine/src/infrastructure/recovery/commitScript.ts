export const COMMIT_SCRIPT = `
-- Validate every target before writing: Redis transactions do not roll back
-- successful commands when another command has a runtime error.
local data = cjson.decode(ARGV[1])
local expected = {'stream', 'hash', 'stream', 'stream', 'stream'}
for index, key in ipairs(KEYS) do
	local kind = redis.call('TYPE', key).ok
	if kind ~= 'none' and kind ~= expected[index] then
		return redis.error_reply('ERR Unexpected recovery key type: ' .. key)
	end
end
local existing = redis.call('XRANGE', KEYS[1], data.id, data.id, 'COUNT', 1)
if #existing > 0 then return redis.error_reply('ERR Command already committed; recover before continuing') end
local latest = redis.call('XREVRANGE', KEYS[1], '+', '-', 'COUNT', 1)
if #latest > 0 and latest[1][1] ~= data.previousId then
	return redis.error_reply('ERR Engine journal writer is out of date')
end
-- A second engine must not commit a later delivery before its predecessor.
local nextCommand = redis.call('XRANGE', KEYS[5], '(' .. data.previousId, '+', 'COUNT', 1)
if #nextCommand == 0 or nextCommand[1][1] ~= data.id then
	return redis.error_reply('ERR Command is not the next engine stream entry')
end
for _, item in ipairs(data.outbound) do
	if item.stream ~= 'to-backend' and item.stream ~= 'client-ws' then
		return redis.error_reply('ERR Unknown engine output stream')
	end
end
redis.call('XADD', KEYS[1], data.id, 'previousId', data.previousId, 'state', data.state)
if data.operationId ~= '' then
	redis.call('HSET', KEYS[2], data.operationId, data.operation)
end
for _, item in ipairs(data.outbound) do
	local key = item.stream == 'to-backend' and KEYS[3] or KEYS[4]
	local fields = {}
	for field, value in pairs(item.payload) do
		table.insert(fields, field)
		table.insert(fields, value)
	end
	redis.call('XADD', key, '*', unpack(fields))
end
return data.id
`;
