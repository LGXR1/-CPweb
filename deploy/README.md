# 免费云主机部署准备

这个项目需要 Node.js 24、能持久保存 SQLite 文件的磁盘，以及能访问的 HTTPS 地址。这里以 Ubuntu 云主机和 Caddy 为例。免费资源的资格、容量和政策由云服务商决定，开通前请核对控制台显示的费用。Oracle Cloud Always Free 是可考虑的方案之一。

部署不会自动购买资源或申请域名。把网站对外开放前，需要拥有可以 SSH 登录的云主机、指向该主机的域名，以及对应的网络和防火墙权限。

## 放置程序

1. 在云主机安装 Node.js 24 和 Caddy。确认 `/usr/bin/node --version` 显示 24.x，并确认服务商和系统防火墙允许公网访问 80、443 端口。不要开放 Node 的 4173 端口。
2. 将项目的 `server.js`、`shared-space.js` 和 `dist/` 放到 `/opt/cpweb/`。确保运行服务的用户可读取这些文件。不要把 `data/` 放进静态目录。
3. 建立系统用户和持久数据目录：

   ```sh
   sudo useradd --system --home-dir /var/lib/cpweb --create-home --shell /usr/sbin/nologin cpweb
   sudo install -d -o cpweb -g cpweb -m 700 /var/lib/cpweb
   sudo install -m 644 /opt/cpweb/deploy/cpweb.service /etc/systemd/system/cpweb.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now cpweb
   ```

   此步骤假设第 2 步也复制了项目的 `deploy/` 目录。若用户已存在，应检查其配置及目录权限后再继续。若 Node 不在 `/usr/bin/node`，须先修改服务文件中的 `ExecStart`。

## 先设置密码，再开放网址

4. 此时不要配置 `CPWEB_ORIGIN`，服务只监听云主机本机的 4173 端口。在自己的电脑上关闭可能占用 4173 的本机网站，然后建立 SSH 端口转发：

   ```sh
   ssh -L 4173:127.0.0.1:4173 你的服务器登录名@你的服务器地址
   ```

   保持 SSH 窗口开启，在自己电脑的浏览器访问 `http://127.0.0.1:4173` 并设置 6 位数字密码。若迁移了旧版共享数据库，需要先验证原账号。验证服务器页面确实是新部署的网站，避免误操作自己电脑上旧的服务。
5. 给域名配置指向云主机公网 IP 的 DNS 记录。把 `Caddyfile.example` 中的示例域名换成真实域名，再按 [Caddy 文档](https://caddyserver.com/docs/quick-starts/reverse-proxy)配置 Caddy。
6. 在云主机写入 `/etc/cpweb.env`，把域名换成真实的 HTTPS 地址，无末尾斜杠。不要在文件中写入数字密码：

   ```text
   CPWEB_ORIGIN=https://home.example.com
   ```

   执行 `sudo systemctl restart cpweb`，再检查 `sudo systemctl status cpweb` 和 Caddy 状态。用不同网络打开 HTTPS 域名，输入 6 位数字密码测试。Caddy 应保留原始 `Host` 头，并转发网站和全部 `/api/` 请求。
7. 如果本机旧版本有记录，先在旧版本导出备份。在 HTTPS 网站登录后通过「备份与恢复」导入。先检查导入结果，再决定如何处理本机数据。

## 维护

- 用网站导出备份，并把备份保存到服务器以外的安全位置。冷备份 SQLite 时先停止服务，再备份整个 `/var/lib/cpweb/` 目录。
- 项目目前把记录和压缩照片放在同一个数据库字段中，共享数据总请求大小上限为 24 MiB。照片多时需要扩展存储方案。
- 免费主机可能因容量不足无法创建，也可能回收空闲实例。不要只依赖云主机上的唯一一份照片。
- 6 位数字仅有一百万种组合。网站限制连续错误尝试，但无法消除密码被猜中的风险。请使用随机数字，且只发给对方。
- 影院需要双方分别选择电影，实际异地语音可能还需要 TURN 中转服务。部署 HTTPS 网站并不自动配置中转。
