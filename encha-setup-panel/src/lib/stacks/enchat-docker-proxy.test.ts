import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { enchat } from "./enchat";
import { VERSAO_MIN_DOCKER_PROXY, enchatUsaDockerProxy } from "./enchat-docker-proxy";
import type { SwarmContext } from "./types";

// R7/I5: socket-proxy do Docker no gerador de stack do EnchaT Grátis, com portão
// por versão. Mesmos sentinelas dos goldens de enchat.test.ts.
const sentinelas = {
  enchat_master_key: "SENT-master-key",
  postgres_password: "SENT-postgres-pw",
  pinfy_master_key: "SENT-pinfy-master",
  pinfy_webhook_token: "SENT-pinfy-webhook",
  pinfy_panel_password: "SENT-pinfy-panel",
  pinfy_db_password: "SENT-pinfy-dbpw",
  pinfy_session_key: "SENT-pinfy-session",
  updater_token: "SENT-updater-token",
  enchat_setup_token: "SENT-setup-token",
};
const valoresComChave = { url_enchat: "crm.exemplo.com", chave_licenca: "SENT-chave-licenca" };

function ctxCom(tag: string, extra: Partial<SwarmContext> = {}): SwarmContext {
  return {
    networkName: "rede_traefik",
    serverName: "vps-teste",
    email: "operador@exemplo.com",
    release: { version: tag, imageRepo: "ghcr.io/enchainterno/enchat-free", imageTag: tag, obrigatoria: false },
    machineId: "0123456789abcdef0123456789abcdef",
    fingerprint: "58132042721689d3e6fb25654444e5b7",
    imagensSuportamSegredos: true,
    ...extra,
  };
}

const fixture = (nome: string): string => readFileSync(path.join(__dirname, "__fixtures__", nome), "utf8");

function blocoDoServico(yaml: string, servico: string): string {
  const linhas = yaml.split("\n");
  const inicio = linhas.findIndex((l) => l === `  ${servico}:`);
  if (inicio === -1) throw new Error(`serviço ${servico} não encontrado no YAML`);
  let fim = linhas.length;
  for (let i = inicio + 1; i < linhas.length; i++) {
    if (/^ {0,2}\S/.test(linhas[i])) {
      fim = i;
      break;
    }
  }
  return linhas.slice(inicio, fim).join("\n");
}
const blocoDeploy = (yaml: string, s: string): string => {
  const b = blocoDoServico(yaml, s);
  return b.slice(b.indexOf("    deploy:"));
};

describe("enchatUsaDockerProxy — o portão por versão", () => {
  it("a mínima provisória é 0.5.1 (ajustar quando a release real sair)", () => {
    expect(VERSAO_MIN_DOCKER_PROXY).toBe("0.5.1");
  });

  it("abre em >= mínima, fecha abaixo", () => {
    expect(enchatUsaDockerProxy("0.5.1")).toBe(true);
    expect(enchatUsaDockerProxy("0.5.2")).toBe(true);
    expect(enchatUsaDockerProxy("0.6.0")).toBe(true);
    expect(enchatUsaDockerProxy("1.0.0")).toBe(true);
    expect(enchatUsaDockerProxy("0.5.0")).toBe(false);
    expect(enchatUsaDockerProxy("0.4.9")).toBe(false);
  });

  it("tag ilegível ou ausente fecha (formato de sempre)", () => {
    expect(enchatUsaDockerProxy(undefined)).toBe(false);
    expect(enchatUsaDockerProxy(null)).toBe(false);
    expect(enchatUsaDockerProxy("latest")).toBe(false);
    expect(enchatUsaDockerProxy("v0.5.1")).toBe(false);
  });

  it('canal beta conta como >= (beta-<12 hex>; "beta" solto não é tag publicada)', () => {
    expect(enchatUsaDockerProxy("beta")).toBe(false);
    expect(enchatUsaDockerProxy("beta-0123456789ab")).toBe(true);
    expect(enchatUsaDockerProxy("beta-xyz")).toBe(false);
    // Auditoria: a gramática é EXATA (a mesma de fixar-versoes.ts) — nada de prefixo.
    expect(enchatUsaDockerProxy("beta-0123456789abc")).toBe(false);
    expect(enchatUsaDockerProxy("beta-0123456789AB")).toBe(false);
  });
});

describe("enchat — abaixo da mínima o YAML é o de hoje, byte a byte", () => {
  it("0.3.2: idêntico ao golden, com docker.sock no updater e sem proxy", () => {
    const yaml = enchat.generateYaml(valoresComChave, sentinelas, ctxCom("0.3.2"));
    expect(yaml).toBe(fixture("enchat-formato-antigo-com-chave-0.3.2.yaml"));
    expect(blocoDoServico(yaml, "enchat_updater")).toContain("/var/run/docker.sock:/var/run/docker.sock");
    expect(yaml).not.toContain("enchat-docker-proxy");
    expect(yaml).not.toContain("enchat_docker_net");
  });

  it("0.4.3 (segredos ligados) e 0.5.0: também sem proxy", () => {
    const y43 = enchat.generateYaml(valoresComChave, sentinelas, ctxCom("0.4.3", { versaoSegredos: "1758900000" }));
    expect(y43).toBe(fixture("enchat-segredos-com-chave-0.4.3.yaml"));
    const y50 = enchat.generateYaml(valoresComChave, sentinelas, ctxCom("0.5.0", { versaoSegredos: "1758900000" }));
    expect(y50).not.toContain("enchat-docker-proxy");
    expect(blocoDoServico(y50, "enchat_updater")).toContain("/var/run/docker.sock");
  });
});

describe.each([
  ["formato antigo (sem segredos)", { imagensSuportamSegredos: false }],
  ["com segredos", { versaoSegredos: "1758900000" }],
])("enchat — a partir da mínima, layout com proxy (%s)", (_nome, extra) => {
  const yaml = enchat.generateYaml(valoresComChave, sentinelas, ctxCom("0.5.1", extra));
  const updater = blocoDoServico(yaml, "enchat_updater");
  const proxy = blocoDoServico(yaml, "enchat-docker-proxy");

  it("o updater não monta docker.sock em lugar nenhum e usa DOCKER_HOST do proxy", () => {
    expect(updater).not.toContain("/var/run/docker.sock");
    expect(updater).toContain('DOCKER_HOST: "tcp://enchat-docker-proxy:2375"');
    expect(updater).toContain('UPDATER_PROXY_SWARM_SERVICE: "enchat_enchat-docker-proxy"');
    expect(updater).toContain("- /var/enchat/updater:/data");
  });

  it("o docker.sock aparece uma única vez no YAML inteiro, no proxy, como único volume", () => {
    expect(yaml.match(/\/var\/run\/docker\.sock:/g)).toHaveLength(1);
    expect(proxy).toContain("      - /var/run/docker.sock:/var/run/docker.sock");
    const volumes = proxy.split("    volumes:\n")[1].split("\n    environment:")[0];
    expect(volumes.trim().split("\n")).toHaveLength(1);
  });

  it("o proxy usa a imagem do updater (mesma tag), comando docker-proxy, sem portas", () => {
    expect(proxy).toContain("image: ghcr.io/enchainterno/enchat-updater:0.5.1");
    expect(proxy).toContain('command: ["docker-proxy"]');
    expect(proxy).toContain("hostname: enchat-docker-proxy");
    expect(proxy).not.toMatch(/^\s+ports:/m);
    expect(proxy).not.toContain("labels:");
  });

  it("política do proxy: repos fixos, binds e nomes completos de serviço (referência do ENCHAT)", () => {
    expect(proxy).toContain('PROXY_REPOS_PERMITIDOS: "ghcr.io/enchainterno,ghcr.io/carlosmaximiliano-cloud"');
    expect(proxy).toContain('PROXY_BINDS_PERMITIDOS: "/var/enchat/media,/var/enchat/updater"');
    expect(proxy).toContain(
      'PROXY_SERVICOS_SWARM: "enchat_enchat_app,enchat_enchat_pinfy,enchat_enchat_updater,enchat_enchat-docker-proxy"'
    );
    expect(proxy).toContain('PROXY_SERVICOS_COM_SOCKET: "enchat_enchat-docker-proxy"');
  });

  it("não declara VERSAO_APLICADA_FILE nem ENV_FILE (Encha Setup segue sem arquivo de env)", () => {
    expect(yaml).not.toContain("VERSAO_APLICADA_FILE");
    expect(yaml).not.toContain("ENV_FILE");
  });

  // Auditoria (mutação): os `toContain` acima deixavam passar o proxy também na rede
  // do Traefik (compartilhada com toda stack da VPS = qualquer contêiner dela chegaria
  // ao socket), uma variável de política a mais (PROXY_MODO_COMPOSE afrouxa o proxy)
  // e segredos montados nele (specDoProxyFixo nega Secrets = autoatualização do proxy
  // morta). O serviço inteiro é contrato: comparado byte a byte.
  it("o serviço do proxy é EXATAMENTE este (rede, volumes, env e deploy)", () => {
    expect(proxy).toBe(
      [
        "  enchat-docker-proxy:",
        "    image: ghcr.io/enchainterno/enchat-updater:0.5.1",
        "    hostname: enchat-docker-proxy",
        '    command: ["docker-proxy"]',
        "    networks:",
        "      - enchat_docker_net",
        "    volumes:",
        "      - /var/run/docker.sock:/var/run/docker.sock",
        "    environment:",
        '      PROXY_REPOS_PERMITIDOS: "ghcr.io/enchainterno,ghcr.io/carlosmaximiliano-cloud"',
        '      PROXY_BINDS_PERMITIDOS: "/var/enchat/media,/var/enchat/updater"',
        '      PROXY_SERVICOS_SWARM: "enchat_enchat_app,enchat_enchat_pinfy,enchat_enchat_updater,enchat_enchat-docker-proxy"',
        '      PROXY_SERVICOS_COM_SOCKET: "enchat_enchat-docker-proxy"',
        '      TZ: "America/Sao_Paulo"',
        "    deploy:",
        "      replicas: 1",
        "      restart_policy:",
        "        condition: any",
        "      placement:",
        "        constraints:",
        "          - node.role == manager",
        "",
      ].join("\n")
    );
  });

  // Os nomes da política vêm do Swarm (stack "enchat" + chave do serviço), não de uma
  // lista solta: todo serviço que o updater troca entra; o Postgres (que ele nunca
  // toca) fica de fora; os nomes que o próprio updater usa batem com a lista.
  it("PROXY_SERVICOS_SWARM = stack + chave de cada serviço que o updater troca, sem o banco", () => {
    const doc = parse(yaml) as {
      services: Record<string, { environment?: Record<string, string>; networks?: string[] }>;
      networks: Record<string, Record<string, unknown>>;
    };
    const chaves = Object.keys(doc.services);
    expect([...chaves].sort()).toEqual(["enchat-docker-proxy", "enchat_app", "enchat_pinfy", "enchat_postgres", "enchat_updater"]);
    const envProxy = doc.services["enchat-docker-proxy"].environment!;
    const lista = envProxy.PROXY_SERVICOS_SWARM.split(",");
    expect([...lista].sort()).toEqual(chaves.filter((k) => k !== "enchat_postgres").map((k) => `enchat_${k}`).sort());
    const envUpd = doc.services.enchat_updater.environment!;
    for (const nome of [envUpd.SWARM_SERVICE, envUpd.PINFY_SWARM_SERVICE, envUpd.UPDATER_PROXY_SWARM_SERVICE, "enchat_enchat_updater"]) {
      expect(lista).toContain(nome);
    }
    expect(envProxy.PROXY_SERVICOS_COM_SOCKET).toBe(envUpd.UPDATER_PROXY_SWARM_SERVICE);
    // Rede do proxy: só a interna, e nela só o updater e o proxy.
    const naRede = chaves.filter((k) => (doc.services[k].networks ?? []).includes("enchat_docker_net"));
    expect(naRede.sort()).toEqual(["enchat-docker-proxy", "enchat_updater"]);
    expect(doc.services["enchat-docker-proxy"].networks).toEqual(["enchat_docker_net"]);
    expect(doc.networks.enchat_docker_net).toEqual({ driver: "overlay", internal: true });
  });

  it("rede interna só entre updater e proxy; o proxy não entra em mais nenhuma rede", () => {
    expect(updater).toContain("      - enchat_net\n      - enchat_docker_net");
    expect(proxy).toContain("    networks:\n      - enchat_docker_net\n");
    expect(proxy).not.toContain("enchat_net\n");
    for (const s of ["enchat_app", "enchat_pinfy", "enchat_postgres"]) {
      expect(blocoDoServico(yaml, s)).not.toContain("enchat_docker_net");
    }
    expect(yaml).toContain("  enchat_docker_net:\n    driver: overlay\n    internal: true\n");
    expect(yaml.split("enchat_docker_net:\n    driver: overlay\n    internal: true")[1] ?? "").not.toContain("attachable");
  });

  it("deploy do proxy espelha o do ENCHAT: restart any, manager; updater e demais intactos", () => {
    expect(blocoDeploy(yaml, "enchat-docker-proxy")).toBe(
      "    deploy:\n      replicas: 1\n      restart_policy:\n        condition: any\n      placement:\n        constraints:\n          - node.role == manager\n"
    );
    const antigo = enchat.generateYaml(valoresComChave, sentinelas, ctxCom("0.5.0", extra));
    for (const s of ["enchat_app", "enchat_updater", "enchat_pinfy", "enchat_postgres"]) {
      expect(blocoDeploy(yaml, s)).toBe(blocoDeploy(antigo, s));
    }
  });

  it("app, Pinfy e Postgres não mudam entre os dois lados do gate (além da tag)", () => {
    const antigo = enchat.generateYaml(valoresComChave, sentinelas, ctxCom("0.5.0", extra));
    for (const s of ["enchat_app", "enchat_pinfy", "enchat_postgres"]) {
      expect(blocoDoServico(yaml, s).replaceAll("0.5.1", "0.5.0")).toBe(blocoDoServico(antigo, s));
    }
  });
});

describe("enchat — canal beta", () => {
  it("tag beta-<sha12> sai com proxy", () => {
    const yaml = enchat.generateYaml(valoresComChave, sentinelas, ctxCom("beta-0123456789ab"));
    expect(blocoDoServico(yaml, "enchat_updater")).not.toContain("/var/run/docker.sock");
    expect(yaml).toContain("image: ghcr.io/enchainterno/enchat-updater:beta-0123456789ab");
  });
});
