export function requireCredentials(): { user: string; pass: string } {
  const user = process.env.OC_USER ?? '';
  const pass = process.env.OC_PASS ?? '';
  if (!user || !pass) {
    throw new Error('请先设置环境变量 OC_USER 与 OC_PASS');
  }
  return { user, pass };
}
