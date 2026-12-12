export function createTaskController({ taskService }) {
  return {
    async list(req, res) { return res.status(200).json({ success: true, data: await taskService.list(req.auth, req.validated.query) }); },
    async create(req, res) { return res.status(201).json({ success: true, data: { task: await taskService.create(req.auth, req.validated.body) } }); },
    async getById(req, res) { return res.status(200).json({ success: true, data: { task: await taskService.getById(req.auth, req.validated.params.taskId) } }); },
    async update(req, res) { return res.status(200).json({ success: true, data: { task: await taskService.update(req.auth, req.validated.params.taskId, req.validated.body) } }); },
    async complete(req, res) { return res.status(200).json({ success: true, data: { task: await taskService.complete(req.auth, req.validated.params.taskId) } }); },
  };
}
