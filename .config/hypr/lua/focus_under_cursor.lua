-- Makes sure the window under the cursor is active when switching between normal/special workspaces
-- Fixes weird focus with pinned windows and special workspaces

local function rect_has(w, p)
	return p.x >= w.at.x and p.x < w.at.x + w.size.x and p.y >= w.at.y and p.y < w.at.y + w.size.y
end

local function topmost_under_cursor()
	local p = hl.get_cursor_pos()
	if not p then
		return nil
	end

	local normal = hl.get_active_workspace()
	local special = hl.get_active_special_workspace()
	local active = hl.get_active_window()
	local include_normal = (not special) or hl.get_config("input.special_fallthrough")

	local best, best_score = nil, -1
	for _, w in ipairs(hl.get_windows()) do
		-- Special workspaces have nil IDs, so compare their full names.
		local on_special = special and w.workspace and w.workspace.name == special.name
		local on_normal = normal and w.workspace and w.workspace.name == normal.name

		if
			w.mapped
			and not w.hidden
			and (w.pinned or on_special or (include_normal and on_normal))
			and rect_has(w, p)
		then
			local score = 0
			if w.floating or w.pinned then
				score = score + 100
			end
			if on_special then
				score = score + 50
			end
			if w.pinned then
				score = score + 10
			end
			if active and w.address == active.address then
				score = score + 30
			end
			if score > best_score then
				best, best_score = w, score
			end
		end
	end
	return best
end

local function focus_without_warp(w)
	local prev = hl.get_config("cursor.no_warps")
	local was_off = (prev == nil or prev == false or prev == 0)
	if was_off then
		hl.config({ cursor = { no_warps = true } })
	end
	local ok, err = pcall(hl.dispatch, hl.dsp.focus({ window = w }))
	if was_off then
		hl.config({ cursor = { no_warps = false } })
	end
	if not ok then
		hl.notification.create({
			text = "focus_under_cursor: focus dispatch failed: " .. tostring(err),
			timeout = 5000,
			icon = "warning",
		})
	end
end

local function enforce_focus_under_cursor()
	local target = topmost_under_cursor()
	local active = hl.get_active_window()
	if target and (not active or target.address ~= active.address) then
		focus_without_warp(target)
	end
end

hl.on("workspace.active", enforce_focus_under_cursor)
hl.on("workspace.special_active", enforce_focus_under_cursor)

return { enforce = enforce_focus_under_cursor }
