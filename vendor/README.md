# 本地前端依赖

以下文件来自相同版本 npm 发布包的浏览器构建，保留各目录内的上游许可文件。Leaflet 和 Papa Parse 用于地图与轨迹导入，Turf 用于路径处理，MapLibre GL JS 用于矢量图层等地图显示。

| 目录 | npm 包 | 版本 |
| --- | --- | --- |
| leaflet | leaflet | 1.9.4 |
| papaparse | papaparse | 5.4.1 |
| turf | @turf/turf | 6.5.0 |
| maplibre | maplibre-gl | 5.24.2 |
| tz-lookup | @photostructure/tz-lookup | 11.8.0 |

漫游总结使用 tz-lookup 在本地估计 IANA 时区，按浏览器内置时区规则转换日出日落时刻。边界附近可能有偏差。查询代码为 CC0，内含的时区索引源自 timezone-boundary-builder 和 OpenStreetMap，单列 ODbL 1.0；Turf 包含附特别许可的 MarchingSquaresJS。两项的来源、许可及取得方式见 [NOTICE](../NOTICE.md)。

本地脚本加载失败时仍可回退到 CDN。在线底图会按样式和边界设置使用 CARTO 或 Esri，适用各自的服务条款。断网时使用 Natural Earth 国家轮廓，无法显示详细道路或地名。
