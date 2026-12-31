# 给本机版补齐数据

下载项目并解压，打开含有 `index.html` 和 `scripts` 的目录。使用 Python 3.9 或更高版本，Windows 可把 `python3` 换成 `py -3`。只用基础版可以跳过这一步。

```sh
python3 scripts/local_data.py
```

直接运行后，终端会显示数据来源与使用说明，按回车（或输入 `y`）确认即可**一键安装全球机场名称与国内完整省、市、区县边界**（无需手动输入编号，也无需额外 Python 依赖）。下载与转换进度会在终端实时显示；若输入 `n` 则取消，不会触发任何下载。

完成后打开 **`local-only/app/index.html`**，或在原项目目录运行下列命令，浏览器访问 <http://127.0.0.1:8000/>。再次使用时直接启动即可，按 Ctrl+C 停止。根目录的 `index.html` 仍是原来的版本。

```sh
python3 scripts/local_data.py --serve
```

个人配置、导入缓存按浏览器来源隔离。尽量沿用同一浏览器、主机名和端口。若从直接打开文件或另一个网址切换，请先备份个人配置、保留原始记录。安装器只获取所选参考数据，不向数据提供方发送个人轨迹或 Key；运行时的在线底图和天气服务另计。

## 数据包清单与命令行参数

| 参数 | 包含内容与数据来源 | 说明 |
| --- | --- | --- |
| 默认运行（无参数） | `--airports` + `--districts`（机场名称 + 国内省市区县） | 推荐入口，无需额外依赖 |
| `--airports` | [OurAirports](https://ourairports.com/data/) 公共领域 CSV，按 IATA 三字码筛选在用机场 | 无需额外依赖 |
| `--districts` | [DataV.GeoAtlas / 高德](https://help.aliyun.com/zh/datav/datav-7-0/user-guide/datav-geoatlas-widgets/) 国内省、市及区县边界（转换至 WGS-84 并简化） | 限本人学习交流，需 `--accept-datav` |
| `--water` | [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) 海陆、河流、湖泊和海域，4 份（不含 FIR） | 需环境图层依赖 |
| `--terrain` | ESA、WorldPop、Beck 和 Natural Earth 的地表覆盖、人口、气候和道路，7 份 | 需环境图层依赖 |
| `--physical` | Terrain Tiles 高程、NASA 夜光与 RESOLVE 生态群系，约 790 份 | 需环境图层依赖 |
| `--basins` | [HydroBASINS](https://www.hydrosheds.org/products/hydrobasins) 7 份（先阅读 [HydroSHEDS 协议 Appendix A](https://data.hydrosheds.org/file/technical-documentation/HydroSHEDS_TechDoc_v1_4.pdf)） | 需 `--accept-hydrosheds` 与环境图层依赖 |
| `--status` / `--serve` | 校验并显示已安装文件 / 启动本机预览服务（`127.0.0.1:8000`） | 随时单独运行 |

仅在上游允许你的用途与获取方式时使用相应选项。个人学习不自动取得再分发许可，命令行里的确认也不能替代授权。项目的 MIT 许可只覆盖原创部分。请保留[各来源、许可、加工与署名说明](DATA_SOURCES.md)；不要将生成的本机版、缓存或整套第三方数据上传到仓库、Release 或托管网站。安装器没有天地图、FIR 或自动抓取 12306 的选项。

## 命令行与环境图层

```sh
# 预览任务，不下载、不写入
python3 scripts/local_data.py --districts --airports --water --plan
# 非交互式一键安装机场与国内省市区县（确认符合 DataV 说明、仅供本人学习交流）
python3 scripts/local_data.py --districts --accept-datav --airports
```

**只有 `--water`、`--terrain`、`--physical`、`--basins` 四个环境图层需要额外依赖**。先安装 curl，推荐使用 64 位 Python 3.11 和独立虚拟环境。栅格处理需要较多内存、磁盘空间及网络流量，建议按需分组安装。Windows 把下面的 `.venv/bin/python` 换成 `.venv\Scripts\python.exe`。

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r scripts/requirements-geo.txt
.venv/bin/python scripts/local_data.py --water
.venv/bin/python scripts/local_data.py --terrain --physical
# 仅当已阅读并接受 HydroSHEDS 许可时执行
.venv/bin/python scripts/local_data.py --basins --accept-hydrosheds
```

## 导入自己有权使用的文件

```sh
python3 scripts/local_data.py --cities cities.geojson --crs wgs84
python3 scripts/local_data.py --cities city-dir --provinces provinces.geojson --counties county-dir --crs gcj02
python3 scripts/local_data.py --stations station_name.js --airport-file airports.csv
```

- 市级必填，省和区县可选。每一级可提供一个文件或存放同级文件的目录。输入为 UTF-8 GeoJSON FeatureCollection，几何类型 Polygon 或 MultiPolygon，坐标按经度、纬度排列，所有层使用同一坐标系。每个要素提供 `properties.name` 和六位 `adcode` 或 `code`。区县可用 `parentCode` 或 `parent.adcode` 指定市。缺省界时按城市分组；局部数据只统计所覆盖地区。导入新的一套自备行政区会替换之前的行政区组合。
- 自备站名表使用完整的 12306 格式（至少 2,000 行站点数据），按文本解析，不运行其 JavaScript。换市界后重新导入站名表可更新同音站的消歧范围。机场 CSV 至少需有 `iata_code,name,type` 三列，支持只给出自己的常用机场。

## 更新、断网与移除

- 新增项目会保留此前安装的其他数据。下载中断后重跑原命令，复用 `local-only/cache/` 中已完成的文件；本次所选项全部成功才替换运行版。更新上游数据时可先移走对应缓存再重跑。来源可能变更或中止服务，无法获取时可用前述自备文件或跳过该层。
- 更新源码后执行 `python3 scripts/local_data.py --sync`，保留原来安装的数据，无需重新下载。在项目根目录运行命令，不在运行版内执行。
- `local-only/app/` 由工具管理，不要在里面放个人文件。检测到手工改动时工具会停止覆盖。若意外断电，先检查 `local-only/.previous/` 中的上一版，确认没有安装进程后再处理 `.installing`。要停用本机版，关闭服务后移走 `local-only/` 即可。
- `local-only/` 和 `.venv/` 已被 Git 和发布脚本排除，不会随仓库提交。
