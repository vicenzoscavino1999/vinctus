// Both provider events and chat replies can split a UTF-8 character across network chunks.
export async function* aiResponseLines(response: Response) {
  if (!response.body) throw new Error('Respuesta vacía del asistente');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) if (line.trim()) yield line;
      if (done) break;
    }
    if (pending.trim()) yield pending;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
