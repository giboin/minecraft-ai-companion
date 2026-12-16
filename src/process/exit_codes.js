// The code an agent process ends with tells the MindServer whether to start it again.
// 1 is a crash, restarted; above 1, the MindServer itself ends (a task run), but for these.

// The world has a player of the agent's name already: starting it again would put that one out,
// which would put this one out in turn. It waits for the player's word instead.
export const NAME_TAKEN_EXIT = 3;
