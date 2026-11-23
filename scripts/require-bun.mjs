const installed = process.versions.bun;
if (!installed || !Bun.semver.satisfies(installed, ">=1.4.5")) {
  console.error("Bun 1.4.5 ou posterior é necessário. Versão atual " + (installed ?? "indisponível") + ". Executa bun upgrade.");
  process.exit(1);
}
