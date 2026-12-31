# 第三方数据与依赖声明

项目原创源码、文档和原创界面图形采用根目录 [MIT License](LICENSE)。下列数据及第三方依赖保留各自许可。用户导入的轨迹、照片定位、日志、交通台账和个人配置不属于发布包。

## GeoNames 世界城市

`data/world-cities.js` 含 [GeoNames cities15000](https://download.geonames.org/export/dump/) 数据，许可为 [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/)。署名：GeoNames，https://www.geonames.org/ 。

本项目筛选国家与地名类别，处理中文别名，舍入坐标，简化人口字段，并加入项目维护的公开目的地事实补充。数据不是最新 GeoNames 数据库的完整镜像，不保证名称、人口或坐标准确及及时。项目补充与编排不改变 GeoNames 部分的许可。

## Natural Earth 世界地图

`data/globe-ne-atlas.js` 和 `data/world-admin-poly.js` 使用 [Natural Earth](https://www.naturalearthdata.com/) 公共领域地图数据。Made with Natural Earth. 本项目做了简化、名称处理、量化及编码。

## 时区查询数据

[`vendor/tz-lookup/tz.js`](vendor/tz-lookup/tz.js) 来自 `@photostructure/tz-lookup` 11.8.0，仅在文件头补充署名和许可链接。查询代码沿用 [CC0](vendor/tz-lookup/LICENSE)；其中的压缩时区索引含 [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) 数据，来自 Evan Siroky 的 [timezone-boundary-builder 2026f](https://github.com/evansiroky/timezone-boundary-builder/releases/tag/2026f)，数据库部分按 [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供，不适用项目 MIT。

随包的 `tz.js` 含完整可机读索引和查询逻辑，可直接取得。上游按地理边界生成近似查询索引，本项目未再改动；见 [版本记录](https://github.com/photostructure/tz-lookup/blob/master/CHANGELOG.md) 和 [构建方法](https://github.com/photostructure/tz-lookup/tree/11.8.0)。再发布该数据库或衍生数据库时，请保留来源、许可及相应的可获取方式。

## 节日与第三方库

`data/festivals.js` 由 lunar-javascript 生成，保留 [原 MIT 许可](vendor/lunar-javascript.LICENSE)。Leaflet、Papa Parse、Turf、MapLibre、tz-lookup 等依赖的版本及许可证见 [vendor/README.md](vendor/README.md) 和各自目录。

`vendor/turf/turf.min.js` 沿用 Turf 6.5.0 的发行文件，内含 Ronny Lorenz 的 MarchingSquaresJS 1.2.0。该组件采用 [AGPL-3.0-or-later](https://www.gnu.org/licenses/agpl-3.0.html) 并附[第 7 节特别许可](https://github.com/RaumZeit/MarchingSquares.js/blob/v1.2.0/LICENSE.md)，允许保留声明分发未修改版本。请保留文件内的两处许可说明；若改动该组件，须公开相应改动。见[组件源代码](https://github.com/RaumZeit/MarchingSquares.js/tree/v1.2.0)。

## 未附带的数据与在线服务

用户可依照[本地安装指南](docs/LOCAL_DATA.md)直接向各来源取得数据。可选机场索引由 [OurAirports](https://ourairports.com/data/) 公共领域 CSV 过滤、去重生成；可选水系由 Natural Earth 简化、编码生成，不含 FIR。DataV / 高德、HydroSHEDS 及各环境图层分别适用上游条件，具体处理与归属见 [来源核查](docs/DATA_SOURCES.md)。

实际纳入与暂缓的数据见 [分发清单](data/distribution.json) 及 [来源核查](docs/DATA_SOURCES.md)。天地图数据文件完全排除。其他暂缓数据只保留空脚本，界面显示“发布版未附数据”。根目录 MIT 不替这些第三方数据授予权利。

底图、天气和路线等在线服务分别适用服务方条款及署名要求；API Key 由使用者在设置中填写，不随项目分发。
