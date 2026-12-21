import { Capacitor, registerPlugin } from "@capacitor/core";

/**
 * Instalação de atualização no Android.
 *
 * O APK é baixado pelo plugin nativo `Updater` e entregue ao PackageInstaller.
 * O Android sempre mostra a confirmação de instalação - o app não instala
 * nada sozinho. Na web não há instalação: o chamador abre a release.
 */
interface UpdaterPlugin {
  installApk(options: { url: string }): Promise<{ started: boolean }>;
}

const Updater = registerPlugin<UpdaterPlugin>("Updater");

export function canInstallNatively(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** Baixa e abre o instalador. Lança erro com mensagem clara em caso de falha. */
export async function installUpdate(apkUrl: string): Promise<void> {
  if (!canInstallNatively()) throw new Error("Instalação automática só no app Android.");
  if (!apkUrl) throw new Error("Esta release não tem APK anexado.");
  await Updater.installApk({ url: apkUrl });
}
