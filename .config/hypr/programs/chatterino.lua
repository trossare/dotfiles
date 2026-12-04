-- Chat
hl.window_rule({
	name = "chatterino-chat",
	size = { "monitor_w*0.3", "monitor_h" },
	pseudo = true,
	match = {
		class = "com.chatterino.chatterino",
	},
})

-- Floating center
hl.window_rule({
	name = "chatterino-floating",
	size = { 400, 400 },
	center = true,
	match = {
		class = "com.chatterino.chatterino",
		float = true,
	},
})

-- Settings
hl.window_rule({
	name = "chatterino-settings",
	size = { 1400, 900 },
	match = {
		class = "com.chatterino.chatterino",
		title = ".* Settings",
		float = true,
	},
})

-- Search
hl.window_rule({
	name = "chatterino-search",
	size = { 400, 1000 },
	match = {
		class = "com.chatterino.chatterino",
		title = "Searching in .* history",
		float = true,
	},
})

-- -- Reply Thread
hl.window_rule({
	name = "chatterino-reply-thread",
	size = { 400, 1000 },
	match = {
		class = "com.chatterino.chatterino",
		title = "Reply Thread .*",
		float = true,
	},
})
