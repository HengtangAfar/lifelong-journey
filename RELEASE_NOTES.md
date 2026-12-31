# 浮生图志 v1.0.0

在浏览器中导入自己的轨迹、停留日志与交通记录，查看足迹地图、年度回忆和地理图鉴。

## 开始使用

- 基础版：解压后直接打开根目录的 `index.html`，无需 Python。
- 补齐数据：在解压目录运行 `python3 scripts/local_data.py`，直接回车确认即可一键安装机场名称与国内完整省、市、区县边界。完成后双击 **`local-only/app/index.html`**，以后直接打开该文件即可。详见 [本地安装指南](docs/LOCAL_DATA.md)。

## 数据与许可

随包提供世界城市和世界轮廓。国内行政区统计、站点名称补全和部分环境图层依赖另行取得的数据。“发布版未附数据”不表示未到访。GitHub 版固定使用原数据模式。

原创源码采用 [MIT](LICENSE)。第三方依赖和数据保留各自许可，见 [NOTICE.md](NOTICE.md) 和 [数据来源与许可](docs/DATA_SOURCES.md)。请勿上传 `local-only/`、个人记录或配置备份。

## 重新打包

新增源码文件不会自动进入发布包；请人工审核并更新 `scripts/release_files.json`。实际文件及排除项见 `RELEASE_MANIFEST.json`，其中 `unlistedSourceFiles` 为未列入清单的候选源码文件数。
