import { describe, expect, it } from "vitest";
import { wordpress, wordpressDbUser } from "./wordpress";
import { mysqlEnsureScript } from "../portainer";
import type { SwarmContext } from "./types";

const ctx = { networkName: "rede_teste" } as SwarmContext;
const senha = "0123456789abcdef0123456789abcdef";

describe("WordPress — banco e usuário MySQL dedicados", () => {
  it("o YAML usa o usuário dedicado e a MESMA senha que o painel cria no MySQL", () => {
    const values = { url_wordpress: "site.exemplo.com", nome_site_wordpress: "Site" };
    const yaml = wordpress.generateYaml(values, { senha_mysql: senha }, ctx);
    const [spec] = wordpress.mysqlDatabases!(values, { senha_mysql: senha });

    expect(yaml).not.toContain("WORDPRESS_DB_USER=root");
    expect(yaml).toContain(`WORDPRESS_DB_USER=${spec.user}`);
    expect(yaml).toContain(`WORDPRESS_DB_PASSWORD=${spec.password}`);
    expect(yaml).toContain(`WORDPRESS_DB_NAME=${spec.database}`);
    expect(spec).toEqual({ database: "Site", user: "wp_Site", password: senha });
  });

  it("usuário: hífen vira _ e respeita o limite de 32 do MySQL", () => {
    expect(wordpressDbUser("minha-loja")).toBe("wp_minha_loja");
    expect(wordpressDbUser("a".repeat(40))).toHaveLength(32);
  });

  it("o script cria banco/usuário de forma idempotente e com nome entre crases", () => {
    const s = mysqlEnsureScript({ database: "minha-loja", user: "wp_minha_loja", password: senha });
    expect(s).toContain("CREATE DATABASE IF NOT EXISTS \\`minha-loja\\`");
    expect(s).toContain("CREATE USER IF NOT EXISTS 'wp_minha_loja'@'%'");
    expect(s).toContain("ALTER USER 'wp_minha_loja'@'%'");
    expect(s).toContain('MYSQL_PWD="$MYSQL_ROOT_PASSWORD"');
  });

  it("recusa valores fora do formato (nada de input livre no shell)", () => {
    expect(() => mysqlEnsureScript({ database: "a`b", user: "wp_x", password: senha })).toThrow();
    expect(() => mysqlEnsureScript({ database: "ok", user: "wp-x", password: senha })).toThrow();
    expect(() => mysqlEnsureScript({ database: "ok", user: "wp_x", password: "x'; DROP" })).toThrow();
  });
});
