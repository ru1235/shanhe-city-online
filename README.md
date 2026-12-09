# 山河大富翁

2 至 4 人联机国风桌游。内外双圈共 63 座城市，新局每人 500 旅费，包含随机本命城市、20 张技能卡、房间聊天、文化任务、自由交易与赠送和四人组队。换乘到另一圈需支付 35 旅费。店铺 1 至 3 级的租金分别为基础租金的 1.25、2.5、4.5 倍。欠款时可自选店铺降级或出售，银行按实际投入的 70% 回收。

[在线试玩](https://shanhe-city-online.pages.dev/)

建房时可选破产赛或 30 轮资产赛，两种胜负规则均支持个人赛和四人组队。资产赛打满 30 轮后按现金加店铺当前投入排名，同分并列。

## 上传到 GitHub

解压后，把 `shanhe`、`shanhe-cloudflare`、`README.md` 和 `.gitignore` 放在同一个仓库根目录，两个源码文件夹保持并列。

## 构建 Cloudflare Pages 发布包

在仓库根目录运行以下命令，需要安装 Node.js 和 Python 3。

```powershell
node shanhe-cloudflare/build.mjs
python shanhe-cloudflare/package-pages.py
```

生成的 `shanhe-cloudflare/shanhe-city-online-pages.zip` 可上传到 Cloudflare Pages。联机服务通过 `DB` 绑定访问 D1。新建数据库时，按文件名顺序执行 `shanhe-cloudflare/migrations/` 下的 SQL。部署到现有游戏站点时，使用其生产环境的 D1 绑定，并确保已执行聊天迁移。

`wrangler.jsonc` 中的数据库 ID 用于本地测试。向 GitHub 推送提交会更新源码仓库。自动更新游戏站点可按需配置 GitHub Actions。
