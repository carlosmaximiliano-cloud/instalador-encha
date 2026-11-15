import { z } from "zod";
import { type StackDefinition, fqdn, slug } from "./types";
import { randomBytes } from "node:crypto";

// Usuário MySQL do site: wp_<slug>, hífen vira _ e corta em 32 (limite do MySQL).
export function wordpressDbUser(slugSite: string): string {
  return `wp_${slugSite.replace(/-/g, "_")}`.slice(0, 32);
}

const schema = z.object({
  url_wordpress: fqdn,
  nome_site_wordpress: slug,
});

export const wordpress: StackDefinition = {
  id: "wordpress",
  repoUrl: "https://github.com/WordPress/WordPress",
  logoUrl: "https://raw.githubusercontent.com/WordPress/WordPress/master/wp-content/themes/twentytwentyone/assets/images/wordpress-logo.svg",
  name: "WordPress",
  description: "Plataforma de blogs e sites mais popular do mundo.",
  category: "cms",
  icon: "layout-dashboard",
  dependsOn: ["traefik-portainer", "mysql", "redis"],
  optionNumber: 34,
  installVia: "panel",
  fields: [
    { name: "url_wordpress", label: "Domínio do WordPress", kind: "domain", placeholder: "loja.encha.ai", group: "Domínios" },
    { name: "nome_site_wordpress", label: "Nome do Site (slug)", kind: "slug", placeholder: "lojaencha", group: "Configuração" },
  ],
  schema,
  // Senha do usuário DEDICADO do site no MySQL (não a do root). O painel cria
  // banco + usuário com ela antes do deploy (mysqlDatabases abaixo) — antes
  // ela era sorteada e posta como senha do root, que nunca batia com a do
  // MySQL: "Error establishing a database connection" em toda instalação.
  generateSecrets: () => [
    { name: "senha_mysql", value: randomBytes(16).toString("hex") },
  ],
  mysqlDatabases: (values, secrets) => {
    const v = values as z.infer<typeof schema>;
    return [{ database: v.nome_site_wordpress, user: wordpressDbUser(v.nome_site_wordpress), password: secrets.senha_mysql }];
  },
  generateYaml(values, secrets, ctx) {
    const v = values as z.infer<typeof schema>;
    const net = ctx.networkName;
    const dbUser = wordpressDbUser(v.nome_site_wordpress);
    return `version: "3.7"
services:

  wordpress_${v.nome_site_wordpress}:
    image: wordpress:latest
    volumes:
      - wordpress_${v.nome_site_wordpress}:/var/www/html
      - wordpress_${v.nome_site_wordpress}_php:/usr/local/etc/php
    networks:
      - ${net}
    environment:
      - WORDPRESS_DB_NAME=${v.nome_site_wordpress}
      - WORDPRESS_DB_HOST=mysql
      - WORDPRESS_DB_PORT=3306
      - WORDPRESS_DB_USER=${dbUser}
      - WORDPRESS_DB_PASSWORD=${secrets.senha_mysql}
      - WP_REDIS_HOST=redis
      - WP_REDIS_PORT=6379
      - WP_REDIS_DATABASE=6
      - VIRTUAL_HOST=${v.url_wordpress}
      - WP_LOCALE=pt_BR
    deploy:
      mode: replicated
      replicas: 1
      placement:
        constraints:
          - node.role == manager
      labels:
        - "traefik.enable=true"
        - "traefik.http.routers.wordpress_${v.nome_site_wordpress}.rule=Host(\`${v.url_wordpress}\`)"
        - "traefik.http.routers.wordpress_${v.nome_site_wordpress}.entrypoints=websecure"
        - "traefik.http.routers.wordpress_${v.nome_site_wordpress}.tls.certresolver=letsencryptresolver"
        - "traefik.http.routers.wordpress_${v.nome_site_wordpress}.service=wordpress_${v.nome_site_wordpress}"
        - "traefik.http.services.wordpress_${v.nome_site_wordpress}.loadbalancer.server.port=80"
        - "traefik.http.services.wordpress_${v.nome_site_wordpress}.loadbalancer.passHostHeader=true"

volumes:
  wordpress_${v.nome_site_wordpress}:
    name: wordpress_${v.nome_site_wordpress}
    external: true
  wordpress_${v.nome_site_wordpress}_php:
    name: wordpress_${v.nome_site_wordpress}_php
    external: true

networks:
  ${net}:
    external: true
`;
  },
  postInstall: {
    accessUrl: (v) => `https://${(v as { url_wordpress: string }).url_wordpress}`,
    notes: ["Acesse o domínio para completar a instalação e criar seu usuário admin."],
  },
  i18n: {
    en: {
      description: "The world's most popular blogging and website platform.",
      fields: {
        url_wordpress: { label: "WordPress Domain", placeholder: "loja.encha.ai", group: "Domains" },
        nome_site_wordpress: { label: "Site Name (slug)", placeholder: "lojaencha", group: "Configuration" },
      },
      notes: ["Go to the domain to complete the installation and create your admin user."],
    },
    es: {
      description: "La plataforma de blogs y sitios web más popular del mundo.",
      fields: {
        url_wordpress: { label: "Dominio de WordPress", placeholder: "loja.encha.ai", group: "Dominios" },
        nome_site_wordpress: { label: "Nombre del Sitio (slug)", placeholder: "lojaencha", group: "Configuración" },
      },
      notes: ["Acceda al dominio para completar la instalación y crear su usuario admin."],
    },
  },
};
