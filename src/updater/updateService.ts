type SignedRelease = {
  version: string;
  download(): Promise<void>;
  install(): Promise<void>;
  close(): Promise<void>;
};

export async function startupUpdate(
  discover: () => Promise<{ updateAvailable: boolean; developmentBuild: boolean }>,
  check: () => Promise<SignedRelease | null>,
  restart: () => Promise<void>
) {
  const release = await discover();
  if (release.developmentBuild || !release.updateAvailable) return;
  const update = await check();
  if (!update) return;
  try {
    await update.download();
  } catch (error) {
    await update.close();
    throw error;
  }
  return {
    version: update.version,
    later: () => update.close(),
    async install() {
      await update.install();
      await restart();
    },
  };
}
