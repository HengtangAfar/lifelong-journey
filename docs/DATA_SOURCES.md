# 内置数据来源与发布范围

核查日期：2026-12-31。范围包括内置文件、生成脚本、依赖内嵌数据和运行时服务；不含个人导入内容。项目原创源码继续采用根目录 [MIT License](../LICENSE)，第三方数据另行适用原许可，项目自身的“禁止商用”声明不能代替上游授权。

## 当前发布决定

GitHub 仅提供下面所列的随包数据和[本机安装工具](LOCAL_DATA.md)。选择下载时，使用者从各来源直接获取，缓存和生成结果只放在 `local-only/`。个人学习和再分发是不同用途；使用者仍需确认上游对用途、下载方式及加工的要求。

`data/distribution.json` 共列出 22 个数据文件：**8 个纳入，9 个仅保留空脚本，5 个天地图文件完全排除**。发布脚本按清单和 SHA-256 核验本地数据。天地图文件只在清单中记录排除决定，不生成占位，也不在公开清单中保留原始哈希。工作区原始数据不删除。

| 文件 | 来源与本地处理 | 当前决定 |
| --- | --- | --- |
| `world-cities.js` | GeoNames cities15000；筛选地名，处理中文别名，舍入坐标，简化人口，并加入项目维护的公开目的地事实补充 | **纳入，CC-BY-4.0**；署名、许可链接和修改说明见 [NOTICE](../NOTICE.md) |
| `globe-ne-atlas.js`、`world-admin-poly.js` | Natural Earth 世界轮廓、国家及一级行政边界；简化、名称处理、量化和编码 | **纳入，公共领域**；保留来源说明 |
| `festivals.js` | lunar-javascript 1.8.2 生成的节日历表 | **纳入**；保留 [上游 MIT 许可](../vendor/lunar-javascript.LICENSE) |
| `studio-mark.svg`、`studio-mark-white.svg`、`studio-mark-porcelain.svg`、`studio-upload.svg` | 项目原创界面图形 | **纳入**；原创部分随项目 MIT |
| `cn-cities-poly.js`、`cn-counties.js`、`cn-provinces.js` | DataV／高德行政区；坐标转换、简化及城市面合并 | **暂缓**；未取得一般 GitHub 再分发的明确授权 |
| `rail-places.js` | 12306 站名索引，部分同名站附有 DataV 城市范围 | **暂缓**；未见 12306 整表再分发授权，另有 DataV 派生依赖 |
| `airport-places.js` | 项目维护的 IATA 代码与中文机场显示名 | **暂缓**；未记录实际整理来源，不冒称来自另一个开放机场库 |
| `environment/boundaries.js` | Natural Earth 海陆、湖海、河流与 FIR 空域合包 | **整包暂缓**；NE 可分发，FIR 对应服务未提供明确许可 |
| `environment/terrain.js` | ESA/C3S 2018 土地覆盖、WorldPop 人口、Beck 气候及 NE 道路混合编码 | **可附条件纳入**；四项来源均已核实，当前包仍暂缓，待补随包署名及加工说明 |
| `environment/physical.js` | Terrain Tiles DEM、NASA 夜光、RESOLVE 群系；另使用 terrain 包的 ESA 土地掩码 | **整包暂缓**；群系和掩码有开放许可依据；待核实 DEM 逐源要求和夜光影像署名 |
| `environment/basins.js` | HydroBASINS v1c Level 3；简化、过滤及中文命名 | **暂缓**；已核实允许附条件集成分发，当前 GitHub 包未落实其终端及下游分发条件 |
| 三份中国省、市、县 GeoJSON 及两个 cn-tianditu 生成包 | 用户自备的天地图可视化数据 | **未附带**；发布版完全排除 |

缺旧下载哈希、存在中文译名或项目事实补充，本身不构成禁止分发的结论。暂缓是当前打包决定；可满足原许可的，应补齐声明后保留，不强制更换来源。

## 已读取的官方依据

**GeoNames。** [官方导出说明](https://www.geonames.org/export/) 允许商业使用；[导出 README](https://download.geonames.org/export/dump/readme.txt) 明确采用 [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)。本地生成器 `scripts/build_boundaries.py` 读取 cities15000，中文名称主要取其别名字段，再做项目处理。当前文件已恢复纳入，NOTICE 已附声明。不声称本地文件等于最新数据库镜像，也不虚构旧下载日期或逐字节比对结果。

**Natural Earth。** [官方使用条款](https://www.naturalearthdata.com/about/terms-of-use/) 将其地图数据置于公共领域。现有两个世界边界文件保留来源与修改说明；该许可只覆盖环境混包中来自 NE 的部分，不能替 FIR 或其他数据授权。

**OurAirports。** [官方数据页](https://ourairports.com/data/) 给出公共领域声明。本机安装器从其 airports.csv 新建表，按三字码过滤、去重，剔除已关闭机场，保留原始名称。它与开发工作区的旧中文机场表来源不同；两者均不随源码附带。

**服务元数据（以具体目录项目为准）。** 本次实际读取了 [FIR 确切服务层](https://services5.arcgis.com/62o2qANhRqripAuB/arcgis/rest/services/ICAO_Flight_Information_Region/FeatureServer/12?f=pjson) 和 [ESA 2018 确切影像服务](https://env1.arcgis.com/arcgis/rest/services/esa_cci_landcover_2018/ImageServer?f=pjson)，两者 `copyrightText` 都为空。进一步匹配具体条目后，ESA 有明确许可，FIR 仍未见开放授权。空字段本身不能用于判断能否再分发。

## HydroBASINS 的具体条件

[HydroBASINS 官方产品页](https://www.hydrosheds.org/products/hydrobasins) 允许科学、教育及商业使用，并明确指向 [HydroSHEDS Technical Documentation v1.4（2022 年 4 月）](https://data.hydrosheds.org/file/technical-documentation/HydroSHEDS_TechDoc_v1_4.pdf) 中的同一许可。已读取 Appendix A，页码采用 PDF 印刷页码：

| 页码及条款 | 与发布相关的条件 |
| --- | --- |
| 24，§2.1.1–2.1.2 | 允许开发，并把数据集成到衍生产品后向终端用户分发；不是因“专用许可”就一律禁止 |
| 24，§1.2；25，§2.1.2 | 终端用户取得数据用于自身使用而非再次分发；须有保护程度不低于原许可的终端协议；禁止作为独立数据产品分发；授权分发者另有书面协议和限制 |
| 25，§2.1.3 | 须传递逆向、反编译等限制，并保护数据不被未经授权复制或分发 |
| 25，§2.2；29，Exhibit B | 须在文档或元数据显著保留规定的完整版权、上游权利及无担保声明 |
| 27，§10.7 | 须保留至少两年的相关活动记录；原文包括终端用户身份、地址等记录要求 |

因此，仅补引用、标注“非商业”或把数据放在 MIT 代码旁，不能宣称已经满足这些条件。当前可独立解码的 `basins.js` 没有配置上述终端及下游分发安排，首发仍排除；这不是对一切集成应用分发的禁止。以后若落实原许可或取得额外授权，可单独许可后纳入。产品引用保留 Lehner & Grill (2013)，DOI `10.1002/hyp.9740`；引用本身不替代协议。

## 国内边界与交通索引

- **原数据模式。** [阿里云 GeoAtlas 文档](https://help.aliyun.com/zh/datav/datav-7-0/user-guide/datav-geoatlas-widgets/) 说明数据来自高德开放平台，限学习交流，版权问题向高德确认。未见一般 GitHub 数据再分发授权。`build_boundaries.py`、`build_counties.py` 的坐标转换以及 `build-provinces.cjs` 的合并不改变此判断。Natural Earth 地球图层另含概览级省界线，不能替代用于落区统计的市县面。
- **天地图。** [下载页面](https://cloudcenter.tianditu.gov.cn/administrativeDivision) 的本地核查记录标明仅供地图可视化。没有据此确认点落区分析或打包再分发。GitHub 版按项目选择排除 5 个文件，固定原模式，无数据源选项。
- **火车站。** `build_transport_places.py` 使用 12306 网站站名资源并加入 DataV 市域范围供同名消歧。[网站服务条款第 12 条](https://kyfw.12306.cn/otn/gonggao/registRule.html) 列出书面许可要求；页面标明该版于 2026-12-28 公布、2027-01-04 生效，本次不把尚未生效的版本当作历史下载时的合同依据。未见相应许可，当前表不纳入。此判断针对整表来源，并非认定单个站名不可使用。
- **机场。** 现有 IATA 代码和中文显示名没有可追溯的输入清单。可补整理记录，或从明确许可的来源重建并单列译名来源。

## 环境数据分项核查

`scripts/build_environment.py` 和 `scripts/build_extra_environment.py` 把多个上游合成四个文件。下列决定按具体数据源给出；不要用单个开放来源覆盖混合包。适用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 的部分须保留合理署名、原作和许可链接、原有声明，并说明所做修改。

| 子图层 | 许可依据及恢复条件 |
| --- | --- |
| 海陆、湖海、河流、道路 | Natural Earth 公共领域，分别在 `boundaries.js`、`terrain.js`。可单独提取；恢复水系时仍须独立标识 FIR 缺失。 |
| 飞行情报区 FIR | [ArcGIS 项目](https://www.arcgis.com/sharing/rest/content/items/4b70cff99cf14565b6671a314c8ea6e8?f=pjson) 与脚本所用服务根路径一致；发布者标记仅供演示、非官方或导航用途，无明确再分发条款。暂缓此层。 |
| 土地覆盖与掩码 | [Esri 环境团队条目](https://www.arcgis.com/sharing/rest/content/items/fe200cff94624a938b042d68beeaa13a?f=pjson) 的 URL 与生成器一致。2018 年 ESA CCI 经 Esri 从 36 类简化为 10 类。许可正文、摘要与法律文本链接均为 CC BY 4.0；3.0 仅出现在图标文件路径。注明 ESA、[产品指南](https://maps.elie.ucl.ac.be/CCI/viewer/download/ESACCI-LC-Ph2-PUGv2_2.0.pdf)、Esri、重采样和掩码处理。条目标为 Beta，重建须固定版本。 |
| 人口密度 | [确切影像服务](https://worldpop.arcgis.com/arcgis/rest/services/WorldPop_Population_Density_1km/ImageServer/info/iteminfo?f=pjson) 明示 CC BY 4.0；署名 WorldPop、CIESIN、Esri，保留[原始 DOI](https://doi.org/10.5258/SOTON/WP00674)，注明选取 2020、分为五档、重采样和编码。 |
| 柯本气候 | [Beck 等原作](https://www.gloh2o.org/koppen/) 为 CC BY 4.0，引用 Beck et al. (2023)。[Stanford 所用镜像的同名元数据](https://data.naturalcapitalalliance.stanford.edu/download/global/koppen_geiger_climatezones/koppen_geiger_climatezones_1991_2020_1km.tif.yml) 也明确 CC BY 4.0，指向[原论文](https://doi.org/10.1038/s41597-023-02549-6)。注明 Natural Capital Alliance 转为云优化 GeoTIFF，项目对 1991–2020 年 1 km 数据做 30 角秒行程编码。元数据未填版次，不推定历史哈希。 |
| 高程 | [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) 的 [Mapzen 逐源说明](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) 涉及多个来源。需核对全球 z4、东亚 z7 的实际输入、各自声明和条件；不能把构建工具的开源许可当作全部高程数据许可。 |
| 夜光 | [NASA Black Marble 2016](https://blackmarble.gsfc.nasa.gov/) 是 GIBS 可视化合成影像；脚本对瓦片亮度分级，不是直接使用物理辐射值。待对应到该影像的署名和第三方组成。夜光与高程另用 ESA 掩码。 |
| 生态群系 | [RESOLVE Ecoregions 2017](https://developers.google.com/earth-engine/datasets/catalog/RESOLVE_ECOREGIONS_2017) 标明 CC BY 4.0。署名 RESOLVE、Dinerstein et al. (2017)，注明将 14 类 BIOME_NUM 栅格化；可与高程、夜光分开。 |
| 流域 | 适用上文 HydroSHEDS 专用协议，不能按普通开放数据处理。 |

## 发布与运行边界

- 依赖中的时区压缩索引和第三方许可例外见 [NOTICE](../NOTICE.md)。源码另含目的地、名称译法、FIR 代码与名称、拼音别名及测试样例；排除多边形和站点表不等于删除所有地名。增补这些表时保留来源记录。
- [CARTO](https://www.carto.com/legal/basemap-terms/) 使用自己的 Key；[Esri](https://www.esri.com/content/dam/arcgisonline/docs/tou_summary.pdf) 的影像、地形、注记及矢量服务另核账户权利。关闭国界也可能发起 Esri 请求。不附瓦片，公开导出应保留各可见图层的署名。
- [Open-Meteo](https://open-meteo.com/en/terms) 免费 API 限非商业用途；接口返回数据按 CC BY 4.0 处理。公开天气图表应标明供应方、ERA5、许可和汇总改动。用户自带天气表按实际来源处理。
- 可选 [OSRM 贴路](https://routing.openstreetmap.de/about.html) 将路径点坐标提交至公共服务，遵守其使用限制，并保留 OSRM 和 OpenStreetMap 署名。依赖加载失败还可能回退至 CDN。

使用者可自行导入个人记录并配置底图 Key；发布脚本不复制个人导入、配置备份、缓存或宣传素材。第三方库保留 `vendor/` 原文许可。底图、天气和路线服务继续适用各自在线条款及署名要求，在线可用不等于允许离线镜像分发。

源码可独立按 MIT 发布。完整数据版本是否一同公开，按各份数据实际授权决定；用户接受非商业条件后，明确允许非商业再分发的可以按原条件纳入，未授予再分发权的仍需确认。实际发布范围以 [分发清单](../data/distribution.json)、生成的 `RELEASE_MANIFEST.json` 及 `RELEASE_NOTES.md` 为准。
