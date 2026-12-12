// IR <-> GeoGebra .ggb
// .ggb = ZIP containing geogebra.xml (plus optional aux entries).
// Writer: <expression label exp/> + <element type label> pairs inside <construction>,
// modeled on ground-truth files (test.ggb / circ1.ggb / sine-curves.ggb).
// Reader: regex parse of expressions/commands/elements -> IR objects with inferred parents.
'use strict';
const { unzip, zip } = require('./zip');
const { decodeExpr } = require('./expr');

const SCALE = 50;            // GSP logical units per GeoGebra unit
const GEO_W = 1000, GEO_H = 800;
const DIVIDER = 0.25;                              // algebra pane share of the window width
// Graphics-view size assumed when fitting the content into the stored viewport.
//
// GeoGebra interprets `<coordSystem xZero yZero scale>` as *logical* pixels measured from the
// graphics view's top-left, and `<euclidianView><size>` has no effect on that placement (verified
// with a controlled pair of minimal files: only the declared offsets moved the axes, while the
// declared size changed nothing).  The number of logical pixels the view actually gets depends on
// the host: the window size, the algebra-pane share, and the UI scale factor (a 125% display makes
// 1000 window pixels equal ~790 logical ones).  None of that is stored in the `.gsp`, so the
// converter cannot reproduce the source viewport and must fit the content defensively: assume a
// modest view (the smallest common one) so the drawing stays on screen even when the host view is
// smaller than the window we ask for.
const VIEW_W = 600, VIEW_H = 500;

// ---------- tag-2311 expression decoding ----------
// Decode a "Calculate"/"Function" object's stored expression program (see src/expr.js)
// into a GeoGebra infix template containing {#id} parent placeholders.
// Returns { exprTpl, args } on success, or null when absent/undecodable.
function decodedExpr(o) {
  const pay = o._raw && o._raw.rich && o._raw.rich[2311];
  if (!pay) return null;
  const r = decodeExpr(pay, o);
  return r.ok ? r : null;
}
// Does the template use the independent variable x (i.e. is it a function, not a number)?
function usesX(tpl) { return /(^|[^A-Za-z0-9_])x([^A-Za-z0-9_]|$)/.test(tpl); }
// ---------------------------------------------------------------------------
// Warning/notice text: every message the converter emits is bilingual (中文 / English).
// `WARN_I18N` maps a message *body* to its full bilingual form; `tr()` is applied at the point
// where warnings are assembled, so the individual emitters can keep short literals.
// ---------------------------------------------------------------------------
const WARN_I18N = {
  // --- tool notes (Chinese) -> bilingual ---
  'GSP iteration -> IterationList(f, iv, start, n)': 'GSP 迭代 → IterationList(函数, 变量, 起点, 次数) / GSP iteration -> IterationList(f, iv, start, n)',
  'coordinate axis emitted as line through its origin': '坐标轴 → 过原点的直线 / coordinate axis emitted as line through its origin',
  'GSP free picture at a fixed position': 'GSP 自由图片（固定位置） / GSP free picture at a fixed position',
  'GSP picture anchored on a point': 'GSP 图片（锚在点上） / GSP picture anchored on a point',
  'GSP picture between two points': 'GSP 图片（两点之间） / GSP picture between two points',
  'GSP picture across three points': 'GSP 图片（三角点） / GSP picture across three points',
  'fixed-coordinate plot point in a custom coordinate system': '自定义坐标系内的固定坐标点 / fixed-coordinate plot point in a custom coordinate system',
  'coordinate-pair readout rendered as dynamic text': '坐标对读数 → 动态文本 / coordinate-pair readout rendered as dynamic text',
  'line-circle root 1 (index form unverified)': '线圆交点①（索引形式未证实） / line-circle root 1 (index form unverified)',
  'line-circle root 2 (index form unverified)': '线圆交点②（索引形式未证实） / line-circle root 2 (index form unverified)',
  'circle-circle root 1 (index form unverified)': '圆圆交点①（索引形式未证实） / circle-circle root 1 (index form unverified)',
  'circle-circle root 2 (index form unverified)': '圆圆交点②（索引形式未证实） / circle-circle root 2 (index form unverified)',
  'point on segment: position not computable, kept fixed': '线段上的点：位置不可计算，保持固定 / point on segment: position not computable, kept fixed',
  'point on segment without a stored parameter (position left to GeoGebra)': '线段上的点：无存储参数（位置交给 GeoGebra） / point on segment without a stored parameter (position left to GeoGebra)',
  'point on line without a stored parameter (position left to GeoGebra)': '直线上的点：无存储参数（位置交给 GeoGebra） / point on line without a stored parameter (position left to GeoGebra)',
  'point on polygon boundary as free-on-path point': '多边形边界上的点 → 可沿路径拖动 / point on polygon boundary as free-on-path point',
  'point on polygon boundary (offset/n)': '多边形边界上的点（偏移/n） / point on polygon boundary (offset/n)',
  'point on transformed segment via path parameter': '变换后线段上的点（按路径参数） / point on transformed segment via path parameter',
  'point on transformed polygon (offset/n)': '变换后多边形上的点（偏移/n） / point on transformed polygon (offset/n)',
  'point on circle as free-on-path point': '圆上的点 → 可沿路径拖动 / point on circle as free-on-path point',
  'point on function plot (free on the graph)': '函数图上的点（可沿图像拖动） / point on function plot (free on the graph)',
  'point on the function graph through an intersection (t98 host)': '函数图与路径的交点（t98 宿主） / point on the function graph through an intersection (t98 host)',
  'rotation by a measured angle (direction from Angle(A,B,C))': '按测量角旋转（方向取 ∠ABC） / rotation by a measured angle (direction from Angle(A,B,C))',
  'rotation by marked angle (tag 2311 decoded; value used as radians)': '按标记角旋转（2311 解码，值按弧度） / rotation by marked angle (tag 2311 decoded; value used as radians)',
  'dilation by a measured ratio': '按测量比例缩放 / dilation by a measured ratio',
  'dilation by a measured value (scale = marker value)': '按测量值缩放（比例=标记值） / dilation by a measured value (scale = marker value)',
  'polar translation (t21): Translate by a fixed vector': '极坐标平移(t21) → 按固定向量平移 / polar translation (t21): Translate by a fixed vector',
  'fixed-angle marked-distance translation (t24): Translate by a measured distance': '定角标记距离平移(t24) → 按测量距离平移 / fixed-angle marked-distance translation (t24): Translate by a measured distance',
  'offset point (t17): direction convention assumed y-down': '偏移点(t17)：方向按 y 向下假定 / offset point (t17): direction convention assumed y-down',
  'unit point of the plot coordinate system': '函数图坐标系的单位点 / unit point of the plot coordinate system',
  'reflection in a circle (inversion)': '关于圆反射（反演） / reflection in a circle (inversion)',
  'arc of a circle': '圆上的弧 / arc of a circle',
  'arc of a circle centred at its first parent (t80)': '以首父为圆心的弧(t80) / arc of a circle centred at its first parent (t80)',
  'arc through three points (t81)': '过三点的弧(t81) / arc through three points (t81)',
  'locus (Sampler): Locus(traced, mover)': '轨迹(Sampler) → Locus(被跟踪点, 驱动点) / locus (Sampler): Locus(traced, mover)',
  'point position along its path (PathParameter)': '点在路径上的相对位置 → PathParameter / point position along its path (PathParameter)',
  'point position mapped onto another straight (t94 projection)': '点位置投影到另一直线(t94 投影) / point position mapped onto another straight (t94 projection)',
  'point on a path at a parameter (t95)': '按参数取路径上的点(t95) / point on a path at a parameter (t95)',
  'segment iterate image -> Sequence of two point-iteration lists': '线段迭代像 → 两个点迭代列表的 Sequence / segment iterate image -> Sequence of two point-iteration lists',
  'intersection of a function graph with a path (t98)': '函数图与路径的交点(t98) / intersection of a function graph with a path (t98)',
  'dynamic plot point (PlotXY) in a coordinate system': '坐标系内的动态绘图点(PlotXY) / dynamic plot point (PlotXY) in a coordinate system',
  'formula text (t73)': '公式文本(t73) / formula text (t73)',
  'function plot (graph of its function)': '函数图（由其函数重现） / function plot (graph of its function)',
  'tool-folder macro instance (aliased to its result object)': '工具文件夹宏实例（别名为其结果对象） / tool-folder macro instance (aliased to its result object)',

  // --- skip reasons (English) -> bilingual ---
  'free object expression (tag 2311) not decodable': 'free object expression (tag 2311) not decodable / 自由对象表达式(2311)无法解码',
  'value-less unlabeled free object (GSP page/origin placeholder)': 'value-less unlabeled free object (GSP page/origin placeholder) / 无值无标签的自由对象(页面/原点占位)',
  'segment needs 2 points': 'segment needs 2 points / 线段需要 2 个点',
  'line needs 2 points': 'line needs 2 points / 直线需要 2 个点',
  'midpoint needs 1-2 parents': 'midpoint needs 1-2 parents / 中点需要 1–2 个父级',
  'circle needs 2 parents': 'circle needs 2 parents / 圆需要 2 个父级',
  'circle: no point centre': 'circle: no point centre / 圆：没有点圆心',
  'circle: radius argument is not a point/segment/number': 'circle: radius argument is not a point/segment/number / 圆：半径参数不是点/线段/数值',
  'perp line: needs a point and a non-function base': 'perp line: needs a point and a non-function base / 垂线：需要点与非函数基准',
  'parallel line: needs a point and a non-function base': 'parallel line: needs a point and a non-function base / 平行线：需要点与非函数基准',
  'bisector needs 3 parents': 'bisector needs 3 parents / 角平分线需要 3 个父级',
  'axis needs origin': 'axis needs origin / 坐标轴需要原点',
  'axis origin is not a point': 'axis origin is not a point / 坐标轴原点不是点',
  'coordinate system (internal; not a GeoGebra object)': 'coordinate system (internal; not a GeoGebra object) / 坐标系(内部对象,非 GeoGebra 对象)',
  'picture without dimensions': 'picture without dimensions / 图片缺少尺寸',
  'picture: unsupported corner layout': 'picture: unsupported corner layout / 图片：角点布局不支持',
  'plot point needs coord sys + (x,y)': 'plot point needs coord sys + (x,y) / 绘图点需要坐标系 + (x,y)',
  'plot point: coordinate system not computable': 'plot point: coordinate system not computable / 绘图点：坐标系不可计算',
  'coordinate pair needs point + coord sys': 'coordinate pair needs point + coord sys / 坐标对需要点 + 坐标系',
  'coordinate pair: coordinate system not computable': 'coordinate pair: coordinate system not computable / 坐标对：坐标系不可计算',
  'intersect needs 2 parents': 'intersect needs 2 parents / 交点需要 2 个父级',
  'point-on-path needs parent': 'point-on-path needs parent / 路径上的点需要父级',
  'point on function plot without a function parent': 'point on function plot without a function parent / 函数图上的点缺少函数父级',
  'point on unsupported path (falls back nowhere)': 'point on unsupported path (falls back nowhere) / 路径上的点：宿主路径不支持',
  'translate preimage/vector must not be text': 'translate preimage/vector must not be text / 平移的原像/向量不能是文本',
  'rotate preimage/centre must not be text': 'rotate preimage/centre must not be text / 旋转的原像/中心不能是文本',
  'dilation preimage/centre must not be text': 'dilation preimage/centre must not be text / 缩放的原像/中心不能是文本',
  'marked-angle rotation needs preimage+center+A+B+C': 'marked-angle rotation needs preimage+center+A+B+C / 标记角旋转需要 原像+中心+A+B+C',
  'segment-ratio dilation needs preimage+center+numSeg+denomSeg': 'segment-ratio dilation needs preimage+center+numSeg+denomSeg / 双段比缩放需要 原像+中心+分子段+分母段',
  'measured-angle rotation needs preimage+center+measure': 'measured-angle rotation needs preimage+center+measure / 测量角旋转需要 原像+中心+角测量',
  'measured angle value not decodable (tag 2311)': 'measured angle value not decodable (tag 2311) / 测量角值无法解码(2311)',
  'marked-ratio dilation needs preimage+center+ratio': 'marked-ratio dilation needs preimage+center+ratio / 标记比缩放需要 原像+中心+比例',
  'marked-ratio dilation center is not a point': 'marked-ratio dilation center is not a point / 标记比缩放的中心不是点',
  'marked-ratio value not decodable (tag 2311)': 'marked-ratio value not decodable (tag 2311) / 标记比值无法解码(2311)',
  'polar translation needs exactly one parent': 'polar translation needs exactly one parent / 极坐标平移需要恰好 1 个父级',
  'polar translation needs (p0,p1,d1) from tag 2003': 'polar translation needs (p0,p1,d1) from tag 2003 / 极坐标平移缺少 tag2003 的 (p0,p1,d1)',
  'fixed-angle marked-distance translation needs preimage+distance': 'fixed-angle marked-distance translation needs preimage+distance / 定角标记距离平移需要 原像+距离',
  'fixed-angle marked-distance translation: fixed angle not stored': 'fixed-angle marked-distance translation: fixed angle not stored / 定角标记距离平移：未存固定角',
  'fixed-angle marked-distance value not decodable (tag 2311)': 'fixed-angle marked-distance value not decodable (tag 2311) / 定角标记距离值无法解码(2311)',
  'fixed-angle marked-distance translation under an anisotropic sketch frame': 'fixed-angle marked-distance translation under an anisotropic sketch frame / 定角标记距离平移：非均匀草图坐标系',
  'fixed-angle marked-distance translation: degenerate direction': 'fixed-angle marked-distance translation: degenerate direction / 定角标记距离平移：方向退化',
  'unit point needs origin+dx': 'unit point needs origin+dx / 单位点需要原点+dx',
  'offset point needs parent + (dx,dy)': 'offset point needs parent + (dx,dy) / 偏移点需要父级 + (dx,dy)',
  'vertical unit point needs origin+scale': 'vertical unit point needs origin+scale / 纵轴单位点需要原点+比例',
  'foot needs point+line': 'foot needs point+line / 垂足需要点+直线',
  'reflection needs preimage+mirror': 'reflection needs preimage+mirror / 反射需要 原像+镜面',
  'reflection mirror unsupported': 'reflection mirror unsupported / 反射镜面不支持',
  'arc needs conic + 2 points': 'arc needs conic + 2 points / 弧需要圆锥曲线 + 2 个点',
  'centred arc needs centre + 2 points': 'centred arc needs centre + 2 points / 圆心弧需要中心 + 2 个点',
  'arc through three points needs 3 points': 'arc through three points needs 3 points / 三点弧需要 3 个点',
  'polygon needs >=3 vertices': 'polygon needs >=3 vertices / 多边形需要 ≥3 个顶点',
  'polygon vertices must all be points': 'polygon vertices must all be points / 多边形顶点必须都是点',
  'locus needs traced + path + mover': 'locus needs traced + path + mover / 轨迹需要 被跟踪点+路径+驱动点',
  'locus: traced object is not a point': 'locus: traced object is not a point / 轨迹：被跟踪对象不是点',
  'locus: mover is not a point on its stated path': 'locus: mover is not a point on its stated path / 轨迹：驱动点不在其路径上',
  'locus of a locus': 'locus of a locus / 轨迹的轨迹(嵌套)',
  'locus: traced point does not depend on the mover': 'locus: traced point does not depend on the mover / 轨迹：被跟踪点不依赖驱动点',
  'locus: traced point is a free point on a path': 'locus: traced point is a free point on a path (its position is not determined by the mover) / 轨迹：被跟踪点是路径上的自由点（位置不由驱动点决定）',
  'curve intersection: a Locus argument is rejected by Intersect': 'curve intersection: a Locus argument is rejected by Intersect / 曲线交点：Intersect 不接受 Locus 参数',
  'angle needs 3 points': 'angle needs 3 points / 角需要 3 个点',
  'angle value needs angle parent': 'angle value needs angle parent / 角值需要角父级',
  'length measure needs segment': 'length measure needs segment / 长度测量需要线段',
  'distance measure: unsupported parents': 'distance measure: unsupported parents / 距离测量：父级不支持',
  'point-line distance: ambiguous parents': 'point-line distance: ambiguous parents / 点线距离：父级有歧义',
  'point-line distance needs 2 parents': 'point-line distance needs 2 parents / 点线距离需要 2 个父级',
  'coordinate distance needs 2 points + coordinate system': 'coordinate distance needs 2 points + coordinate system / 坐标距离需要 2 点 + 坐标系',
  'slope measure needs line/segment': 'slope measure needs line/segment / 斜率测量需要直线/线段',
  'perimeter needs 1 parent': 'perimeter needs 1 parent / 周长需要 1 个父级',
  'circumference needs 1 parent': 'circumference needs 1 parent / 圆周长需要 1 个父级',
  'area needs 1 parent': 'area needs 1 parent / 面积需要 1 个父级',
  'radius needs 1 parent': 'radius needs 1 parent / 半径需要 1 个父级',
  'arc angle needs 1 parent': 'arc angle needs 1 parent / 弧角度需要 1 个父级',
  'arc length needs 1 parent': 'arc length needs 1 parent / 弧长需要 1 个父级',
  'point-position measure: unsupported host': 'point-position measure: unsupported host / 点位置测量：宿主不支持',
  'point at a parameter needs a value + a path': 'point at a parameter needs a value + a path / 参数点需要 值 + 路径',
  'point at a parameter: cannot tell path from value': 'point at a parameter: cannot tell path from value / 参数点：无法区分路径与值',
  'point at a parameter: value not decodable': 'point at a parameter: value not decodable / 参数点：值无法解码',
  'iterate image needs [object, iteration]': 'iterate image needs [object, iteration] / 迭代像需要 [对象, 迭代]',
  'segment iterate image: endpoints are not points/numbers': 'segment iterate image: endpoints are not points/numbers / 线段迭代像：端点不是点/数值',
  'curve intersection needs two paths': 'curve intersection needs two paths / 曲线交点需要两条路径',
  'ratio measure: unsupported parents': 'ratio measure: unsupported parents / 比值测量：父级不支持',
  'abscissa needs point + coordinate system': 'abscissa needs point + coordinate system / 横坐标需要 点 + 坐标系',
  'ordinate needs point + coordinate system': 'ordinate needs point + coordinate system / 纵坐标需要 点 + 坐标系',
  'plotXY needs x,y,coordinate system': 'plotXY needs x,y,coordinate system / PlotXY 需要 x,y,坐标系',
  'formula text (t73) is empty': 'formula text (t73) is empty / 公式文本(t73)为空',
  'formula references a segment/circle by value (measure semantics not modelled)': 'formula references a segment/circle by value (measure semantics not modelled) / 公式按值引用线段/圆(度量语义未建模)',
  'formula references a non-numeric object by value': 'formula references a non-numeric object by value (points/texts/lists are not scalars in GeoGebra) / 公式按值引用了非数值对象（点/文本/列表在 GeoGebra 中不是标量）',
  'text/metric content (tag 2311) not decodable': 'text/metric content (tag 2311) not decodable / 文本/度量内容(2311)无法解码',
  'polygon/button hybrid (not geometry)': 'polygon/button hybrid (not geometry) / 多边形/按钮混合体(非几何)',
  'action button without metadata': 'action button without metadata / 动作按钮缺少元数据',
  'action button without targets': 'action button without targets / 动作按钮缺少目标',
  'move button needs an even target count': 'move button needs an even target count / 移动按钮目标数须为偶数',
  'move button pair ambiguous (source/destination)': 'move button pair ambiguous (source/destination) / 移动按钮配对有歧义(源/目标)',
  'function plot without an emittable function': 'function plot without an emittable function / 函数图缺少可发射的函数',
  'function definition (tag 2311) not decodable / geometry-valued refs': 'function definition (tag 2311) not decodable / geometry-valued refs / 函数定义(2311)无法解码/含几何值引用',
  'macro instance: result object not emittable': 'macro instance: result object not emittable / 宏实例：结果对象不可发射',
  'iteration: count not decoded (tag 2314 +16)': 'iteration: count not decoded (tag 2314 +16) / 迭代：次数无法解码(tag 2314 +16)',
  'iteration: image object missing': 'iteration: image object missing / 迭代：缺少像对象',
  'iteration: image not emittable': 'iteration: image not emittable / 迭代：像不可发射',
  'iteration: count appears in the body and is not a constant': 'iteration: count appears in the body and is not a constant / 迭代：次数出现在表达式里且不是常量',
  'iteration needs a preimage and its image': 'iteration needs a preimage and its image / 迭代需要 原像 与 其像',
  'iteration: image does not depend on the preimage (multi-variable?)': 'iteration: image does not depend on the preimage (multi-variable?) / 迭代：像不依赖原像(多变量?)',
  'iteration: start is not a point/number (would degrade in GeoGebra)': 'iteration: start is not a point/number (would degrade in GeoGebra) / 迭代：起点不是点/数值(在 GeoGebra 会退化)',
  'not an iteration object': 'not an iteration object / 不是迭代对象',
  'custom transform: definition source is not a point': 'custom transform: definition source is not a point / 自定义变换：定义源不是点',
  'custom transform: definition source not referenced': 'custom transform: definition source not referenced / 自定义变换：未引用定义源',
  'custom transform: prototype not emittable': 'custom transform: prototype not emittable / 自定义变换：原型不可发射',
  'custom transform: only point-valued prototypes supported': 'custom transform: only point-valued prototypes supported / 自定义变换：仅支持点值原型',
  'custom transform: unexpected parent layout': 'custom transform: unexpected parent layout / 自定义变换：父级布局异常',
  'custom transform: unsupported preimage kind': 'custom transform: unsupported preimage kind / 自定义变换：原像类型不支持',
  'all move targets skipped': 'all move targets skipped / 移动目标全部被跳过',
  'all button targets skipped': 'all button targets skipped / 按钮目标全部被跳过',
  'button plan without metadata': 'button plan without metadata / 按钮计划缺少元数据',
  'point on circle: stored parameter form not decodable (initial position left to GeoGebra)': 'point on circle: stored parameter form not decodable (initial position left to GeoGebra) / 圆上的点：存储参数形式无法解码(初值交给 GeoGebra)',
  'point on circle: position not computable (initial position left to GeoGebra)': 'point on circle: position not computable (initial position left to GeoGebra) / 圆上的点：位置不可计算(初值交给 GeoGebra)',
  'circle centre was the second parent (radius first)': 'circle centre was the second parent (radius first) / 圆的圆心是第二个父级(半径在前)',
  'custom-transform image: P->X substitution into the prototype': 'custom-transform image: P->X substitution into the prototype / 自定义变换像：把 P→X 代入原型',
  'animate button without animatable target': 'animate button without animatable target / 动画按钮缺少可动画目标',
  'depends on skipped object': 'depends on skipped object / 依赖被跳过的对象',
  'unresolved parent': 'unresolved parent / 父对象无法解析',
  'value not stored in GSP; assumed': 'value not stored in GSP; assumed / GSP 未存该值，假定为',
  'no definition for ': 'no definition for / 无定义：',
  'action button kind ': 'action button kind / 动作按钮类型',
  'unknown GSP type ': 'unknown GSP type / 未知 GSP 类型'
};
// Translate a message body to bilingual (keeps the reference id/label intact).  Unknown bodies
// are returned unchanged.
function tr(body) {
  if (!body) return body;
  if (WARN_I18N[body]) return WARN_I18N[body];
  for (const k of Object.keys(WARN_I18N)) {
    if (body.startsWith(k)) return WARN_I18N[k] + body.slice(k.length);
  }
  return body;
}
// Bilingual helper for dynamically-built messages:  bi('中文', 'English').
const bi = (zh, en) => zh + ' / ' + en;

// An object whose definition is a function of x (t71/t72/t78) is not a straight, so it can
// never be the base of PerpendicularLine/Line/etc.  Used to avoid `PerpendicularLine(f,...)`.
function isFunctionObject(o) {
  if (!o) return false;
  const d = decodedExpr(o);
  return !!(d && usesX(d.exprTpl));
}
// A decoded formula may reference a segment/circle/arc/line by label, meaning its *measured*
// value in GSP (e.g. a segment's length) — which we don't model, and which would emit e.g.
// `seg * x` (invalid).  Points are left alone (they may be used via x()/y()).  Returns false
// when the expression must be skipped.
const MEASURE_GEOM_KINDS = new Set(['segment', 'circleOn', 'circleRadiusObj', 'circleRadiusSeg',
  'circleRadiusPoint', 'arc', 'arcCenter', 'arc3Points', 'polygon', 'line2pt', 'perpLine',
  'parallelLine', 'angleBisector', 'axis']);
// Kinds that can never act as a scalar in a decoded arithmetic expression.  The decoder emits
// {#id} bare (it has no x()/y() wrappers), so any geometric reference would make GeoGebra
// reject the expression; texts and lists are invalid operands as well.
function nonScalarKind(q) {
  if (!q) return false;
  // A calculation (t48) *is* a scalar: chained formulas (B = A + 1) must be allowed.  t48 shares
  // the 'text' kind with real text objects, so key off the source type instead.
  if (q.srcType === 48) return false;
  // 'free' covers both free points (t0 with coords) and free numbers/parameters (t0 without
  // coords).  Only the former is a non-scalar.
  if (q.kind === 'free') return !!q.coords;
  if (q.kind === 'text' || q.kind === 'iterationList' || q.kind === 'iteration') return true;
  return POINT_KINDS.has(q.kind) || SEG_KINDS.has(q.kind) || LINE_KINDS.has(q.kind) ||
    CIRC_KINDS.has(q.kind) || q.kind === 'locus' || q.kind === 'arc' || q.kind === 'arcCenter' ||
    q.kind === 'arc3Points' || q.kind === 'image' || q.kind === 'polygon';
}
function decodedRefsUsable(dec, byId) {
  if (!dec || !dec.args) return true;
  for (const id of dec.args) {
    const q = byId.get(id);
    if (!q) continue;
    if (MEASURE_GEOM_KINDS.has(q.kind) || nonScalarKind(q)) return false;
  }
  return true;
}
// Evaluate a template that is a plain constant (number / pi / e / unary minus / ^).
// Returns a JS number, or null if it contains anything else.
function constValue(tpl) {
  const s = tpl.trim();
  let m;
  if ((m = /^\(-\s*(.+)\)$/.exec(s))) { const v = constValue(m[1]); return v === null ? null : -v; }
  if ((m = /^(-?\d+(?:\.\d+)?)(?:\s*\^\s*(-?\d+(?:\.\d+)?))?$/.exec(s)))
    return Math.pow(Number(m[1]), m[2] === undefined ? 1 : Number(m[2]));
  if (s === 'pi') return Math.PI;
  if (s === 'e') return Math.E;
  return null;
}

// ---------- helpers ----------
function fmt(v) {
  if (typeof v !== 'number' || !isFinite(v)) return '0';
  if (v === 0 || Math.abs(v) < 1e-12) return '0';   // snap rounding noise (e.g. cos 90°)
  // GeoGebra reads 'e' as Euler's number, so scientific notation must NEVER be emitted:
  // "4.6e-17" would be parsed as 4.6*e-17.  Expand it to a plain decimal string instead.
  let s = Number(v.toPrecision(12)).toString();
  if (!/[eE]/.test(s)) return s;
  let neg = false;
  if (s[0] === '-') { neg = true; s = s.slice(1); }
  const parts = s.split(/[eE]/);
  const mant = parts[0], ex = parseInt(parts[1], 10);
  const mp = mant.split('.');
  const digits = mp[0] + (mp[1] || '');
  const pointPos = mp[0].length + ex;
  let out;
  if (pointPos <= 0) out = '0.' + '0'.repeat(-pointPos) + digits;
  else if (pointPos >= digits.length) out = digits + '0'.repeat(pointPos - digits.length);
  else out = digits.slice(0, pointPos) + '.' + digits.slice(pointPos);
  return (neg ? '-' : '') + out;
}
function xmlEsc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function toGgb(c, unit) {           // -> ggb coords
  if (!c) return null;
  if (unit === 'ggb') return { x: c.x, y: c.y };
  return { x: c.x / SCALE, y: -c.y / SCALE };
}
function toGsp(c) {                 // ggb -> gsp logical (y-down)
  return { x: c.x * SCALE, y: -c.y * SCALE };
}

// ---------- kind classification ----------
const POINT_KINDS = new Set(['free', 'midpoint', 'pointOnPath', 'intersectLL',
  'intersectLC1', 'intersectLC2', 'intersectCC1', 'intersectCC2', 'foot', 'offsetPoint',
  'unitX', 'squareUnitY', 'rectUnitY', 'rotateImage', 'dilateImage', 'translateImage', 'plotPoint', 'plotXY',
  'pointAtParam', 'curveIntersect', 'customXformPt', 'macro']);
const LINE_KINDS = new Set(['line2pt', 'perpLine', 'parallelLine', 'angleBisector', 'axis']);
const SEG_KINDS = new Set(['segment']);
// Anything GeoGebra accepts as the straight base of Line()/PerpendicularLine()/etc.
const STRAIGHT_KINDS = new Set(['segment', 'line2pt', 'perpLine', 'parallelLine', 'angleBisector', 'axis']);
const XFORM_KINDS = new Set(['translateImage', 'rotateImage', 'dilateImage', 'reflectImage',
  'markedAngleRotate', 'measuredAngleRotate', 'segRatioDilate', 'markedRatioDilate', 'implicitRotate',
  'fixedAngleMarkedDistance']);
// Follow a chain of affine images back to the original object kind ('segment'/'line'/...).
function straightBaseKind(obj, byId, depth) {
  let cur = obj, guard = 0;
  while (cur && XFORM_KINDS.has(cur.kind) && guard++ < 16) cur = byId.get(cur.parents[0]);
  return cur ? cur.kind : null;
}
// Is this object a *free* point on a path?  Such a point carries its own path parameter, so
// its position is not determined by any other object.  GeoGebra's Locus(Q,P) therefore
// rejects it even when Q's host path depends on P (verified with minimal files: a traced
// `Point(segment)` fails while `Midpoint(segment)` succeeds).  Affine images and macro
// aliases of a free path point inherit the free parameter.
function isFreePathPoint(o, byId) {
  let cur = o, guard = 0;
  while (cur && guard++ < 16) {
    if (cur.kind === 'pointOnPath') return true;
    if (XFORM_KINDS.has(cur.kind) || cur.kind === 'macro') { cur = byId.get(cur.parents[0]); continue; }
    return false;
  }
  return false;
}
// Does object `fromId` transitively depend on `targetId`?
function dependsOn(fromId, targetId, byId) {
  const seen = new Set(); const stack = [fromId];
  while (stack.length) {
    const id = stack.pop();
    if (id === targetId) return true;
    if (seen.has(id)) continue; seen.add(id);
    const o = byId.get(id); if (!o) continue;
    // A t32 macro instance is emitted as an alias of parents[0]; its remaining serialised
    // parents are macro *arguments* and create no edge in the emitted construction.  The
    // dependency test must therefore follow the emitted graph, or a Locus whose mover is
    // reachable only through a macro argument is emitted but rejected by GeoGebra.
    for (const p of (o.srcType === 32 ? o.parents.slice(0, 1) : o.parents)) stack.push(p);
  }
  return false;
}
const CIRC_KINDS = new Set(['circleOn', 'circleRadiusSeg', 'circleRadiusObj']);
const NUM_KINDS = new Set(['measureDistance', 'measureDistPtLine', 'measureCoordDistance',
  'measureLengthSeg', 'measureSlope', 'measurePerimeter', 'measureCircumference', 'measureArea', 'measureRadius',
  'measureArcAngle', 'measureArcLength',
  'abscissa', 'ordinate', 'angleMeasure', 'angle', 'angleValue', 'ratioMeasure', 'pathParam']);

function isPointish(o) {
  if (!o) return false;
  if (o.kind === 'free') return !!o.coords;
  if (XFORM_KINDS.has(o.kind))
    return isPointish(o._byId ? o._byId.get(o.parents[0]) : null);
  return POINT_KINDS.has(o.kind);
}
// Resolve an object to a point id: itself if it is point-like, its centre if it is a circle
// (GSP lets a circle's centre be measured), else null.
function pointLikeId(id, byId) {
  const o = byId.get(id);
  if (!o) return null;
  if (isPointish(o)) return id;
  if (CIRC_KINDS.has(o.kind) && o.parents && o.parents.length && isPointish(byId.get(o.parents[0])))
    return o.parents[0];
  return null;
}
// GSP `Draggable` objects (a moveAction drags the *source* of each pair toward the
// *destination*): free points, points-on-path and the coordinate-system unit points.
function isDraggable(o) {
  if (!o) return false;
  if (o.kind === 'free') return !!o.coords;
  return o.kind === 'pointOnPath' || o.kind === 'unitX' || o.kind === 'squareUnitY' || o.kind === 'rectUnitY';
}
function elemTypeOf(o, byId) {
  if (!o) return 'point';
  if (o.kind === 'free') return o.coords ? 'point' : 'numeric';
  if (SEG_KINDS.has(o.kind)) return 'segment';
  if (LINE_KINDS.has(o.kind)) return 'line';
  if (CIRC_KINDS.has(o.kind)) return 'conic';
  if (o.kind === 'polygon') return 'polygon';
  // Arcs are emitted as GeoGebra conic *parts* (Arc(...)), which Intersect/transforms accept.
  if (o.kind === 'arc' || o.kind === 'arcCenter' || o.kind === 'arc3Points') return 'conic';
  // A Locus is a GeoLocus, not a conic: transforms accept it, but Intersect does not.
  if (o.kind === 'locus') return 'locus';
  // A macro instance is emitted as an alias of its result object.
  if (o.kind === 'macro') return elemTypeOf(byId.get(o.parents[0]), byId);
  if (NUM_KINDS.has(o.kind)) return 'numeric';
  if (o.kind === 'text') return 'text';
  if (o.kind === 'image') return 'image';
  if (XFORM_KINDS.has(o.kind))
    return elemTypeOf(byId.get(o.parents[0]), byId);
  return 'point';
}

// Element types that GeoGebra's transform commands (Translate/Rotate/Dilate/Reflect) accept
// as a preimage.  Numbers and texts are rejected ("error in <expression>"), and GSP does
// serialise transforms of measurements, so callers must guard with this set.
const GEOM_ELEMS = new Set(['point', 'line', 'segment', 'conic', 'locus', 'image', 'polygon']);
function isGeomElem(et) { return GEOM_ELEMS.has(et); }

// Resolve the three defining points (A,B,C; B = vertex) of an angle measure used
// as a transform marker.  Handles a geometric angle (t41/t113), an angle value
// (t120, whose parent is the angle), and a t48 label wrapping one.
function angleTriple(o, byId) {
  if (!o) return null;
  if ((o.srcType === 41 || o.srcType === 113) && o.parents.length >= 3) return o.parents.slice(0, 3);
  if (o.srcType === 120 && o.parents.length >= 1) return angleTriple(byId.get(o.parents[0]), byId);
  if (o.kind === 'text') {
    for (const id of o.parents) { const t = angleTriple(byId.get(id), byId); if (t) return t; }
  }
  return null;
}
// Ratio measure (t47, SimpleMeasure): either Ratio/Segments (measureType 8, two
// segment parents) or Ratio/Points (measureType 11, three point parents). Returns
// the reference ids plus a `{#id}`-placeholder template, or null when unsupported.
function ratioTemplate(o, byId) {
  if (!o || o.srcType !== 47) return null;
  if (o.parents.length === 2) {
    const a = byId.get(o.parents[0]), b = byId.get(o.parents[1]);
    if (a && b && a.kind === 'segment' && b.kind === 'segment')
      return { obj: o, ids: o.parents.slice(),
        tpl: 'Length({#' + o.parents[0] + '})/Length({#' + o.parents[1] + '})' };
  }
  // measureType 11: parents are [A,B,C] and the value is |AC|/|AB|, negated when
  // angle BAC > 90° (SimpleMeasure case 11 + computed3PtRatio). The sign equals the
  // sign of the dot product A→B · A→C, which is orientation-independent.
  // Coordinate arithmetic (x()/y()) is used instead of Vector()/Distance() because a
  // point emitted as `P + t*(Q-P)` is typed by GeoGebra as a vector, which would make
  // Vector()/Distance() misbehave; x()/y() are valid for points and vectors alike.
  if (o.parents.length === 3) {
    const [A, B, C] = o.parents;
    if ([A, B, C].every(id => { const q = byId.get(id); return q && isPointish(q); })) {
      const xA = 'x({#' + A + '})', yA = 'y({#' + A + '})';
      const xB = 'x({#' + B + '})', yB = 'y({#' + B + '})';
      const xC = 'x({#' + C + '})', yC = 'y({#' + C + '})';
      const bx = '(' + xB + '-' + xA + ')', by = '(' + yB + '-' + yA + ')';
      const cx = '(' + xC + '-' + xA + ')', cy = '(' + yC + '-' + yA + ')';
      return { obj: o, ids: [A, B, C],
        tpl: '(If(' + bx + '*' + cx + ' + ' + by + '*' + cy + ' < 0, -1, 1)) * ' +
             '(sqrt(' + cx + '^2 + ' + cy + '^2) / sqrt(' + bx + '^2 + ' + by + '^2))' };
    }
  }
  return null;
}

// Resolve a ratio measure used as a dilation marker, optionally wrapped in a t48 label.
function ratioInfo(o, byId) {
  const r = ratioTemplate(o, byId);
  if (r) return r;
  if (o && o.kind === 'text') {
    for (const id of o.parents) { const s = ratioInfo(byId.get(id), byId); if (s) return s; }
  }
  return null;
}

// Resolve the marker of a DilationMR (t33) / MeasuredAngleRotation (t29) to a
// numeric GeoGebra expression.  In GSP the marker is a SimpleMeasure: a ratio
// (t47, possibly wrapped in a t48 label), a marked number whose value lives in
// its tag-2311 program, or an ordinary measurement (Length t36, Distance t37,
// Angle t41, …).  For the latter we reuse the object's own numeric plan instead
// of guessing, so anything that is not already a verified numeric plan stays
// unresolved (and the caller skips it).
function markerNumeric(mk, byId) {
  if (!mk) return null;
  const r = ratioInfo(mk, byId);
  if (r) return { exprTpl: r.tpl, args: r.ids, src: r.obj };
  const dec = decodedExpr(mk);
  if (dec && !usesX(dec.exprTpl)) return { exprTpl: dec.exprTpl, args: dec.args };
  if (NUM_KINDS.has(mk.kind)) {
    const p = planOf(mk, byId);
    if (p && !p.skip && p.elem === 'numeric' && p.exprTpl)
      return { exprTpl: p.exprTpl, args: p.args || [] };
  }
  return null;
}

// ---------- label assignment ----------
const RESERVED = new Set(['x', 'y', 'z', 'x_', 'y_', 'z_', 'e', 'i', 'pi', 'exp', 'ln', 'log', 'sin', 'cos', 'tan',
  'sqrt', 'abs', 'min', 'max', 'sum', 'length', 'distance', 'midpoint', 'segment',
  'circle', 'line', 'intersect', 'translate', 'rotate', 'dilate', 'foot', 'slope',
  'polygon', 'vector', 'point', 'number', 'text', 'function', 'list']);
function sanitizeLabel(raw, used, stemHint) {
  let base = String(raw || '').trim().replace(/\[(\d+)\]/g, '_$1');  // m[1] -> m_1
  if (!/^[A-Za-z][A-Za-z0-9_']{0,14}$/.test(base)) {
    base = ''; // must generate
  } else if (RESERVED.has(base) || RESERVED.has(base.toLowerCase())) {
    // NOTE: GeoGebra reserves the bare single-letter coordinate names x/y/z *and their
    // single-underscore forms* x_/y_/z_ (those denote the axes), so a user object labelled
    // "x_" can never be referenced and every command using it fails to load.  Use "_1"
    // (verified: x_1/x__/xa are all referenceable, only x_/y_/z_ are not).
    base = base + '_1';
  }
  let lab = base || null;
  if (lab) {
    if (used.has(lab)) lab = null;
  }
  if (!lab) {
    const stem = base || stemHint || 'O';
    if (!used.has(stem)) lab = stem;
    else {
      let n = 2;
      while (used.has(stem + '_' + n)) n++;
      lab = stem + '_' + n;
    }
  }
  used.add(lab);
  return lab;
}

// Reference pair (p1,p2) of a straight object, as GeoGebra point expressions.
// GSP parameterises a point on any straight as p1 + φ·(p2−p1) (see PointOnStraight.Constrain):
//   segment/line2pt       : p1,p2 = the two defining points
//   parallel(P, base)     : p1,p2 = P ∓ d/2      (d = base direction vector)
//   perpendicular(P, base): p1,p2 = P ∓ perp(d)/2
//   angleBisector(A,B,C)  : p1 = B, p2 = B + fixed-length bisector direction
// Tells whether an axis object is the horizontal x-axis (record 2309 = 1) or
// the vertical y-axis (0). Falls back to the conventional label.
function axisHorizontal(o) {
  const rich = (o._raw && o._raw.rich) || {};
  if (rich[2309] && Buffer.from(rich[2309]).length >= 4)
    return Buffer.from(rich[2309]).readUInt32LE(0) === 1;
  return o.label === 'x';
}

// Effective pixel scale of a unit point (see the t52/t54/t55 note below).
function unitScaleOf(o, byId, depth) {
  if (!o || (depth || 0) > 16) return null;
  if (o.kind === 'unitX' || o.kind === 'rectUnitY')
    return (o.params && o.params.length) ? o.params[0] : null;
  if (o.kind === 'squareUnitY')
    return unitScaleOf(byId.get(o.parents[0]), byId, (depth || 0) + 1);
  return null;
}
// Resolve the true origin point of a unit point.  SimpleUnitPoint's origin is its parent
// point; SquareUnitPoint/RectangularUnitPoint chain to the origin of a parent unit point
// (UnitPoint.getOriginX).
function unitPointOrigin(o, byId) {
  const unitish = k => k === 'unitX' || k === 'squareUnitY' || k === 'rectUnitY';
  let cur = o, g = 0;
  while (cur && unitish(cur.kind) && g++ < 16) {
    const p = byId.get(cur.parents[0]);
    if (p && unitish(p.kind)) { cur = p; continue; }
    return cur.parents[0];
  }
  return null;
}

// ---------- sketch coordinate system (custom axes) ----------
// A sketch can define its own coordinate system: a gCoordSys (t61) over two axes (t58), each
// anchored at an origin point and a unit point (often t52/t54 unit points).  Functions are
// plotted in that system while ordinary points live in sketch-pixel space, so the two only
// agree once everything is expressed in the system's units.  When such a frame exists we emit
// all coordinates in frame units; GeoGebra's own axes then coincide with the sketch's, and
// measured slopes/ratios keep the sketch's units.
function pxOfPoint(o, byId, depth) {
  if (!o || (depth || 0) > 16) return null;
  if (o.coords && Number.isFinite(o.coords.x) && Number.isFinite(o.coords.y))
    return { x: o.coords.x, y: o.coords.y };
  if (o.kind === 'unitX' && o.params && o.params.length) {
    const orgId = unitPointOrigin(o, byId);
    const b = pxOfPoint(byId.get(orgId != null ? orgId : o.parents[0]), byId, (depth || 0) + 1);
    if (b) return { x: b.x + o.params[0], y: b.y };
  }
  if (o.kind === 'rectUnitY' || o.kind === 'squareUnitY') {
    const s = unitScaleOf(o, byId, 0);
    const orgId = unitPointOrigin(o, byId);
    const b = pxOfPoint(byId.get(orgId != null ? orgId : o.parents[0]), byId, (depth || 0) + 1);
    if (b && s != null) return { x: b.x, y: b.y - s };  // +dy = up (sketch pixels are y-down)
  }
  return null;
}

// Pixel radius of a GSP circle (t64 family): either the distance center->on-point or the
// length of the radius segment.  Returns null when it cannot be resolved numerically.
function circleRadiusPx(circ, byId, depth) {
  if (!circ || (depth || 0) > 24) return null;
  const center = byId.get((circ.parents || [])[0]);
  const p2 = byId.get((circ.parents || [])[1]);
  if (!center || !p2) return null;
  if (SEG_KINDS.has(p2.kind) && p2.parents.length === 2) {
    const a = gspPosXY(byId.get(p2.parents[0]), byId, (depth || 0) + 1);
    const b = gspPosXY(byId.get(p2.parents[1]), byId, (depth || 0) + 1);
    if (a && b) return Math.hypot(b.x - a.x, b.y - a.y);
    return null;
  }
  const c = gspPosXY(center, byId, (depth || 0) + 1);
  const p = gspPosXY(p2, byId, (depth || 0) + 1);
  if (c && p) return Math.hypot(p.x - c.x, p.y - c.y);
  return null;
}

// Numeric position (GSP logical, y-down) of a point-like object.  Used to seed a
// GeoGebra point that lives on a path: GeoGebra stores such a point's position in
// <coords> and restores its path parameter from them (GeoPoint.setCoords ->
// path.pointChanged), which is the only way to get a *changeable* — hence
// animatable — point on a path (AlgoPointOnPath.isChangeable() is `param == null`).
// Returns null when the position cannot be computed from stored data.
function gspPosXY(o, byId, depth) {
  if (!o || (depth || 0) > 24) return null;
  const free = pxOfPoint(o, byId, depth || 0);
  if (free) return free;
  if (o.kind === 'midpoint') {
    if (o.parents.length >= 2) {
      const a = gspPosXY(byId.get(o.parents[0]), byId, (depth || 0) + 1);
      const b = gspPosXY(byId.get(o.parents[1]), byId, (depth || 0) + 1);
      if (a && b) return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    } else if (o.parents.length === 1) {
      const s = byId.get(o.parents[0]);
      if (s && SEG_KINDS.has(s.kind) && s.parents.length === 2) {
        const a = gspPosXY(byId.get(s.parents[0]), byId, (depth || 0) + 1);
        const b = gspPosXY(byId.get(s.parents[1]), byId, (depth || 0) + 1);
        if (a && b) return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      }
    }
    return null;
  }
  if (o.kind === 'pointOnPath') {
    const path = byId.get(o.parents[0]);
    if (!path) return null;
    const ps = o.params || [];
    // circle: the point's position is stored as a unit direction (px,py) in a y-UP frame,
    // while the file's point coordinates are y-down, so the y component is negated:
    // position = center + r·(px, −py).  Verified against a GSP render of
    // ref-ctrl/angle_bisector.gsp (G has py>0 and is rendered above the centre).
    // The one-parameter form is NOT a decodable position: its value does not match the
    // point's rendered angle in the corpus (it is animation state / a constraint handle),
    // so it is left for GeoGebra to choose.
    if (CIRC_KINDS.has(path.kind) && path.parents.length === 2 && ps.length >= 2) {
      const n = Math.hypot(ps[0], ps[1]);
      if (!(n > 0.9 && n < 1.1)) return null;
      const c = gspPosXY(byId.get(path.parents[0]), byId, (depth || 0) + 1);
      const r = circleRadiusPx(path, byId, (depth || 0) + 1);
      if (c && r != null) return { x: c.x + r * ps[0], y: c.y - r * ps[1] };
      return null;
    }
    const t = ps.length ? ps[0] : null;
    if (t === null) return null;
    if (SEG_KINDS.has(path.kind) && path.parents.length === 2) {
      const a = gspPosXY(byId.get(path.parents[0]), byId, (depth || 0) + 1);
      const b = gspPosXY(byId.get(path.parents[1]), byId, (depth || 0) + 1);
      if (a && b) return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
    }
    if (LINE_KINDS.has(path.kind)) {
      // GSP stores the point's parameter relative to the line's reference pair, which for a
      // `line2pt` is just its two defining points (same convention as the t15 emitter).
      const pl = straightPts(path, byId, depth || 0);
      if (pl) return { x: pl.a.x + t * (pl.b.x - pl.a.x), y: pl.a.y + t * (pl.b.y - pl.a.y) };
    }
    if (path.kind === 'polygon' && path.parents.length >= 3) {
      // GSP stores offset = edgeIndex + φ; walk that edge by the fractional part.
      const n = path.parents.length, off = ((t % n) + n) % n;
      const e = Math.floor(off), f = off - e;
      const a = gspPosXY(byId.get(path.parents[e]), byId, (depth || 0) + 1);
      const b = gspPosXY(byId.get(path.parents[(e + 1) % n]), byId, (depth || 0) + 1);
      if (a && b) return { x: a.x + f * (b.x - a.x), y: a.y + f * (b.y - a.y) };
    }
    return null;
  }
  if (o.kind === 'intersectLL' && o.parents.length === 2) {
    // line-line intersection is unique; both straights must be `segment`/`line2pt`.
    const l1 = straightPts(byId.get(o.parents[0]), byId, depth || 0);
    const l2 = straightPts(byId.get(o.parents[1]), byId, depth || 0);
    if (l1 && l2) {
      const d1 = { x: l1.b.x - l1.a.x, y: l1.b.y - l1.a.y };
      const d2 = { x: l2.b.x - l2.a.x, y: l2.b.y - l2.a.y };
      const den = d1.x * d2.y - d1.y * d2.x;
      if (Math.abs(den) > 1e-9) {
        const t = ((l2.a.x - l1.a.x) * d2.y - (l2.a.y - l1.a.y) * d2.x) / den;
        return { x: l1.a.x + t * d1.x, y: l1.a.y + t * d1.y };
      }
    }
    return null;
  }
  // ---- affine transforms (needed e.g. when a circle's on-point — which fixes its radius —
  //      is itself a transformed point: 阴阳鱼's #2 = t21 translation of the centre) ----
  const d = (depth || 0) + 1;
  if (o.kind === 'translateImage' && o.parents.length === 3) {
    const p = gspPosXY(byId.get(o.parents[0]), byId, d);
    const a = gspPosXY(byId.get(o.parents[1]), byId, d);
    const b = gspPosXY(byId.get(o.parents[2]), byId, d);
    if (p && a && b) return { x: p.x + (b.x - a.x), y: p.y + (b.y - a.y) };
    return null;
  }
  if (o.kind === 'implicitRotate' && o.parents.length === 1) {
    // t21 polar translation: image = parent + d1·(cosθ, −sinθ), d1 at tag-2003 +32, θ from (−p0,p1).
    const p = gspPosXY(byId.get(o.parents[0]), byId, d);
    const raw = o._raw && o._raw.paramRaw;
    const d1 = raw && raw.length >= 40 ? raw.readDoubleLE(32) : NaN;
    const p0 = (o.params || [])[0], p1 = (o.params || [])[1];
    if (p && Number.isFinite(d1) && Number.isFinite(p0) && Number.isFinite(p1)) {
      const th = Math.atan2(-p0, p1);
      return { x: p.x + d1 * Math.cos(th), y: p.y - d1 * Math.sin(th) };
    }
    return null;
  }
  if (o.kind === 'rotateImage' && o.parents.length === 2) {
    // GSP Rotater: x' = x·cosA + y·sinA, y' = y·cosA − x·sinA (x,y relative to the centre).
    const p = gspPosXY(byId.get(o.parents[0]), byId, d);
    const c = gspPosXY(byId.get(o.parents[1]), byId, d);
    if (p && c) {
      const A = rotateAngleDeg(o) * Math.PI / 180;
      const ca = Math.cos(A), sa = Math.sin(A);
      const x = p.x - c.x, y = p.y - c.y;
      return { x: x * ca + y * sa + c.x, y: y * ca - x * sa + c.y };
    }
    return null;
  }
  if (o.kind === 'dilateImage' && o.parents.length === 2) {
    const p = gspPosXY(byId.get(o.parents[0]), byId, d);
    const c = gspPosXY(byId.get(o.parents[1]), byId, d);
    const k = (o.params || [])[0];
    if (p && c && Number.isFinite(k)) return { x: c.x + k * (p.x - c.x), y: c.y + k * (p.y - c.y) };
    return null;
  }
  if (o.kind === 'offsetPoint' && o.parents.length >= 1 && (o.params || []).length >= 2) {
    const p = gspPosXY(byId.get(o.parents[0]), byId, d);
    if (p) return { x: p.x + o.params[0], y: p.y + o.params[1] };
    return null;
  }
  if (o.kind === 'reflectImage' && o.parents.length === 2) {
    // Only the point mirror (point symmetry) is resolved here.
    const m = byId.get(o.parents[1]);
    if (isPointish(m)) {
      const p = gspPosXY(byId.get(o.parents[0]), byId, d);
      const mp = gspPosXY(m, byId, d);
      if (p && mp) return { x: 2 * mp.x - p.x, y: 2 * mp.y - p.y };
    }
    return null;
  }
  return null;
}

// File-coordinate endpoints of a straight object, for gspPosXY.  Only segment / line2pt
// (their defining endpoints); derived straights (perp/parallel/bisector) are not resolved.
function straightPts(o, byId, depth) {
  const d = (depth || 0) + 1;
  if (!o || d > 24) return null;
  if ((o.kind === 'segment' || o.kind === 'line2pt') && o.parents.length >= 2) {
    const a = gspPosXY(byId.get(o.parents[0]), byId, d);
    const b = gspPosXY(byId.get(o.parents[1]), byId, d);
    if (a && b) return { a, b };
  }
  return null;
}

// Can GeoGebra animate the object described by this plan?  Only a point that is
// free *on a path* (plan.pathXY) qualifies.  A plain free point is not animatable,
// and neither is a plain number: GeoNumeric.isAnimatable() requires an active
// slider interval (`isIntervalMinActive() && isIntervalMaxActive()`), which our
// numerics do not carry.  A GSP parameter target therefore stays unconverted
// rather than emitting a script GeoGebra rejects.
function planIsAnimatable(p) {
  return !!(p && !p.skip && p.elem === 'point' && p.pathXY);
}
// A target a GeoGebra script can reposition with SetCoords: a free point or a
// free-on-path point (both are changeable in GeoGebra).
function planSettable(p) {
  return !!(p && !p.skip && p.elem === 'point' && (p.pathXY || (p.free && p.free.xy)));
}
function sketchFrame(ir, byId) {
  // Only meaningful (and only safe) when the sketch has a single, unambiguous coordinate
  // system: multiple coordinate systems make the "active" frame ambiguous, and the derived
  // units become unreliable.
  const systems = ir.objects.filter(o => o.srcType === 61 && o.parents && o.parents.length >= 2);
  if (systems.length !== 1) return null;
  const cs = systems[0];
  const axes = cs.parents.map(id => byId.get(id))
    .filter(o => o && o.srcType === 58 && o.parents && o.parents.length >= 2);
  if (axes.length < 2) return null;
  const O = pxOfPoint(byId.get(axes[0].parents[0]), byId, 0) || pxOfPoint(byId.get(axes[1].parents[0]), byId, 0);
  if (!O) return null;
  let Ux = null, Uy = null;
  const vecs = [];
  for (const ax of axes) {
    const u = pxOfPoint(byId.get(ax.parents[1]), byId, 0);
    if (!u) continue;
    vecs.push({ v: { x: u.x - O.x, y: u.y - O.y }, horiz: axisHorizontal(ax) });
  }
  if (vecs.length < 2) return null;
  if (!Ux) { const e = vecs.find(e => e.horiz) || vecs.find(e => Math.abs(e.v.x) >= Math.abs(e.v.y)); if (e) Ux = e.v; }
  if (!Uy) { const e = vecs.find(e => !e.horiz && e.v !== Ux) || vecs.find(e => e.v !== Ux); if (e) Uy = e.v; }
  if (!Ux || !Uy) return null;
  const det = Ux.x * Uy.y - Ux.y * Uy.x;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-6) return null;
  const uxLen = Math.hypot(Ux.x, Ux.y), uyLen = Math.hypot(Uy.x, Uy.y);
  if (!(uxLen > 0) || !(uyLen > 0)) return null;
  const ratio = uyLen / uxLen;                     // guard against mis-read unit points
  if (ratio < 0.2 || ratio > 5) return null;
  const inv = (dx, dy) => ({ x: (Uy.y * dx - Uy.x * dy) / det, y: (Ux.x * dy - Ux.y * dx) / det });
  return {
    O, Ux, Uy, uxLen, uyLen,
    pt(p) {                                    // sketch-pixel point -> frame coordinates
      return inv(p.x - O.x, p.y - O.y);
    },
    disp(dx, dy) { return inv(dx, dy); },      // sketch-pixel displacement -> frame (ggb) displacement
  };
}
// t72 function plot: the tag-2306 record stores the plotted x-domain [xmin, xmax] (frame units).
function plotDomain(o) {
  const recs = (o._raw && o._raw.recs) || [];
  for (const r of recs)
    if (r.tag === 2306 && r.pay.length >= 16) return [r.pay.readDoubleLE(0), r.pay.readDoubleLE(8)];
  return null;
}

// Evaluate a GeoGebra expression template numerically at x = xVal.  Only expressions that
// are self-contained (no {#id} object references, so no measurements/parameters) are
// evaluated; anything else returns null and the caller leaves the position to GeoGebra.
function evalConstExpr(tpl, xVal) {
  if (!tpl || /\{#/.test(String(tpl))) return null;
  let s = String(tpl).replace(/\^/g, '**').replace(/π/g, 'PI');
  if (!/^[\s0-9eE+\-*/().,a-zA-Z_]*$/.test(s)) return null;
  try {
    // eslint-disable-next-line no-new-func
    const f = new Function('x', 'with (Math) { return (' + s + '); }');
    const v = f(xVal);
    return Number.isFinite(v) ? v : null;
  } catch (e) { return null; }
}

// Scalar (origin, unit) of one coordinate axis, as GeoGebra expressions.
// Axis4 (origin point + unit point) → origin = x/y(point), unit = px/SCALE.
// Axis3 (parent coordinate system)  → inherit from that coordinate system.
function axisScaleRef(o, byId, R, depth) {
  if (!o || (depth || 0) > 8) return null;
  const P = o.parents.map(i => byId.get(i));
  const horiz = axisHorizontal(o);
  if (P.length >= 2 && isPointish(P[0])) {
    const up = P[1];
    const origin = (horiz ? 'x(' : 'y(') + R(o.parents[0]) + ')';
    const ids = o.parents[0] != null ? [o.parents[0]] : [];
    const s = unitScaleOf(up, byId, 0);
    if (s != null) return { origin, unit: fmt(s / SCALE), ids };
    // Unit defined by a numeric measurement (t48/t37/...): reference the emitted numeric.
    // Its GeoGebra value is already in output units, so the coordinate readout matches
    // the sketch (verified on cs#129 of Sample.gsp: unit Parameter "单位点" = 1, and the
    // circle Circle(O,"R"=4) crosses the x-axis at ±4 units).
    if (up && (NUM_KINDS.has(up.kind) || up.kind === 'text' || (up.kind === 'free' && !up.coords)))
      return { origin, unit: R(o.parents[1]), ids: ids.concat([o.parents[1]]) };
    // t56: the axis' unit is inherited from another axis (its parent).
    if (up && up.srcType === 56 && up.parents && up.parents.length) {
      const pa = byId.get(up.parents[0]);
      if (pa && pa.kind === 'axis') {
        const ref = axisScaleRef(pa, byId, R, (depth || 0) + 1);
        if (ref) return { origin, unit: ref.unit, ids: ids.concat(ref.ids || []) };
      }
    }
    return null;                                   // unit defined by an unsupported object
  }
  if (P.length === 1) {
    const cs = coordSysRef(P[0], byId, R);
    if (cs) return { origin: horiz ? cs.ox : cs.oy, unit: horiz ? cs.ux : cs.uy, ids: cs.ids };
  }
  return null;
}

// Origin/unit of a gCoordSys (t61), as GeoGebra expressions, or null.  `ids` lists every
// object the expressions reference, so callers can add them to their plan's args (and thus
// cascade correctly when one of them is skipped).
function coordSysRef(o, byId, R) {
  if (!o) return null;
  // When the whole sketch is emitted in its own coordinate system (a single frame), the
  // system IS GeoGebra's: origin (0,0), unit 1.
  if (byId && byId.frame) return { ox: '0', ux: '1', oy: '0', uy: '1', ids: [] };
  // A measurement stored against a function plot (t72) really uses that plot's own
  // coordinate system (its t61 parent); resolve through it.
  if (o.srcType === 72) {
    const cs = (o.parents || []).map(id => byId.get(id)).find(p => p && p.srcType === 61);
    return cs ? coordSysRef(cs, byId, R) : null;
  }
  const P = o.parents.map(i => byId.get(i));
  if (P.length === 2 && P[0] && P[1] && P[0].kind === 'axis' && P[1].kind === 'axis') {
    const ax = axisScaleRef(P[0], byId, R), ay = axisScaleRef(P[1], byId, R);
    if (ax && ay) return { ox: ax.origin, ux: ax.unit, oy: ay.origin, uy: ay.unit,
      ids: [...new Set([].concat(ax.ids || [], ay.ids || []))] };
    return null;
  }
  if (P.length === 2 && isPointish(P[0]) && isPointish(P[1])) {
    const d = 'Distance(' + R(o.parents[0]) + ',' + R(o.parents[1]) + ')';
    return { ox: 'x(' + R(o.parents[0]) + ')', oy: 'y(' + R(o.parents[0]) + ')', ux: d, uy: d, ids: o.parents.slice() };
  }
  if (P.length === 1 && P[0] && CIRC_KINDS.has(P[0].kind) && P[0].parents.length >= 2) {
    const cen = P[0].parents[0], on = P[0].parents[1];
    const rad = 'Distance(' + R(cen) + ',' + R(on) + ')';
    return { ox: 'x(' + R(cen) + ')', oy: 'y(' + R(cen) + ')', ux: rad, uy: rad, ids: [cen, on] };
  }
  return null;
}

// Rotation angle in degrees.  GSP stores the rotation as (sin, cos) in its y-down
// frame plus a cached angle that may be in DEGREES or RADIANS depending on how the
// sketch was authored.  Derive the angle from the sine/cosine instead (y-down → y-up
// flips the sign), which is unit-independent.
function rotateAngleDeg(o) {
  const p = o.params || [];
  if (p.length >= 2 && (Math.abs(p[0]) > 1e-12 || Math.abs(p[1]) > 1e-12))
    return Math.atan2(-p[0], p[1]) * 180 / Math.PI;
  return p.length >= 3 ? p[2] : 0;
}

function straightRef(obj, byId, R) {
  const ids = [];
  const rec = o => {
    if (!o) return null;
    if (o.kind === 'segment' || o.kind === 'line2pt') {
      if (o.parents.length < 2) return null;
      ids.push(o.parents[0], o.parents[1]);
      return { p1: R(o.parents[0]), p2: R(o.parents[1]) };
    }
    if (o.kind === 'parallelLine' || o.kind === 'perpLine') {
      // .gsp stores these as [thruPt, baseStraight] (e.g. [midpoint, segment]);
      // GeoGebra's ParallelLine/PerpendicularLine take (<Point>, <Line>) too.
      if (o.parents.length < 2) return null;
      const base = rec(byId.get(o.parents[1]));
      if (!base) return null;
      ids.push(o.parents[0]);
      const P = '(' + R(o.parents[0]) + ')';
      const d = '((' + base.p2 + ')-(' + base.p1 + '))';
      const dir = o.kind === 'perpLine' ? 'PerpendicularVector(' + d + ')' : d;
      return { p1: P + '-0.5*' + dir, p2: P + '+0.5*' + dir };
    }
    if (o.kind === 'angleBisector') {
      if (o.parents.length < 3) return null;
      const A = R(o.parents[0]), B = R(o.parents[1]), C = R(o.parents[2]);
      ids.push(o.parents[0], o.parents[1], o.parents[2]);
      const c = fmt(Math.sqrt(9000) / (2 * SCALE));   // 0.5·√9000 GSP px in GeoGebra units
      const dir = '((' + c + '/Distance(' + A + ',' + B + '))*((' + A + ')-(' + B + '))'
        + '+(' + c + '/Distance(' + C + ',' + B + '))*((' + C + ')-(' + B + ')))';
      return { p1: '(' + B + ')', p2: '(' + B + ')+' + dir };
    }
    if (o.kind === 'axis') {
      // Axis4 reference pair (GSP px, y-down → GeoGebra units):
      //   horizontal: origin ± 200 px          → O ± (4,0)
      //   vertical  : origin-200 … origin-600  → O+(0,4) … O+(0,12)
      if (o.parents.length < 1 || !isPointish(byId.get(o.parents[0]))) return null;
      ids.push(o.parents[0]);
      const O = '(' + R(o.parents[0]) + ')';
      return axisHorizontal(o)
        ? { p1: O + '+(-4,0)', p2: O + '+(4,0)' }
        : { p1: O + '+(0,4)', p2: O + '+(0,12)' };
    }
    // Affine image of a straight: transform its two defining points.  This lets a
    // reflected/rotated/translated segment act as the mirror of another reflection.
    if (XFORM_KINDS.has(o.kind) && o.parents.length >= 1) {
      const base = rec(byId.get(o.parents[0]));
      if (!base) return null;
      if (o.kind === 'translateImage' && o.parents.length === 3) {
        ids.push(o.parents[1], o.parents[2]);
        const v = 'Vector(' + R(o.parents[1]) + ',' + R(o.parents[2]) + ')';
        return { p1: 'Translate(' + base.p1 + ',' + v + ')', p2: 'Translate(' + base.p2 + ',' + v + ')' };
      }
      if (o.kind === 'rotateImage' && o.parents.length === 2 && o.params.length >= 3) {
        ids.push(o.parents[1]);
        const a = fmt(rotateAngleDeg(o)) + '\u00B0', c = R(o.parents[1]);
        return { p1: 'Rotate(' + base.p1 + ',' + a + ',' + c + ')', p2: 'Rotate(' + base.p2 + ',' + a + ',' + c + ')' };
      }
      if (o.kind === 'dilateImage' && o.parents.length === 2 && o.params.length >= 1) {
        ids.push(o.parents[1]);
        const r0 = fmt(o.params[0]), c = R(o.parents[1]);
        return { p1: 'Dilate(' + base.p1 + ',' + r0 + ',' + c + ')', p2: 'Dilate(' + base.p2 + ',' + r0 + ',' + c + ')' };
      }
      if (o.kind === 'markedAngleRotate' && o.parents.length === 5) {
        ids.push(o.parents[1], o.parents[2], o.parents[3], o.parents[4]);
        const a = 'Angle(' + R(o.parents[2]) + ',' + R(o.parents[3]) + ',' + R(o.parents[4]) + ')';
        const c = R(o.parents[1]);
        return { p1: 'Rotate(' + base.p1 + ',' + a + ',' + c + ')', p2: 'Rotate(' + base.p2 + ',' + a + ',' + c + ')' };
      }
      if (o.kind === 'segRatioDilate' && o.parents.length === 4) {
        ids.push(o.parents[1], o.parents[2], o.parents[3]);
        const r0 = 'Length(' + R(o.parents[2]) + ')/Length(' + R(o.parents[3]) + ')';
        const c = R(o.parents[1]);
        return { p1: 'Dilate(' + base.p1 + ',' + r0 + ',' + c + ')', p2: 'Dilate(' + base.p2 + ',' + r0 + ',' + c + ')' };
      }
      if (o.kind === 'measuredAngleRotate' && o.parents.length === 3) {
        const tri = angleTriple(byId.get(o.parents[2]), byId);
        if (!tri) return null;
        ids.push(o.parents[1], ...tri);
        const a = 'Angle(' + tri.map(R).join(',') + ')';
        const c = R(o.parents[1]);
        return { p1: 'Rotate(' + base.p1 + ',' + a + ',' + c + ')', p2: 'Rotate(' + base.p2 + ',' + a + ',' + c + ')' };
      }
      if (o.kind === 'markedRatioDilate' && o.parents.length === 3) {
        const r0 = ratioInfo(byId.get(o.parents[2]), byId);
        if (!r0) return null;
        ids.push(o.parents[1], ...r0.ids);
        const c = R(o.parents[1]);
        return { p1: 'Dilate(' + base.p1 + ',' + r0.tpl + ',' + c + ')', p2: 'Dilate(' + base.p2 + ',' + r0.tpl + ',' + c + ')' };
      }
      if (o.kind === 'reflectImage' && o.parents.length === 2) {
        const mObj = byId.get(o.parents[1]);
        if (isPointish(mObj)) {
          ids.push(o.parents[1]);
          const m = R(o.parents[1]);
          return { p1: 'Reflect(' + base.p1 + ',' + m + ')', p2: 'Reflect(' + base.p2 + ',' + m + ')' };
        }
        const mb = rec(mObj);
        if (!mb) return null;
        const ml = 'Line(' + mb.p1 + ',' + mb.p2 + ')';
        return { p1: 'Reflect(' + base.p1 + ',' + ml + ')', p2: 'Reflect(' + base.p2 + ',' + ml + ')' };
      }
      return null;
    }
    return null;
  };
  const r = rec(obj);
  return r ? { p1: r.p1, p2: r.p2, ids: [...new Set(ids)] } : null;
}

// Core of a GSP iteration (t76 fixed count / t89 count-as-parents[0]): the recurrence
// expression f (with the preimage replaced by the iteration variable "iv") and the count.
function iterationCore(it, byId) {
  const R = id => '{#' + id + '}';
  if (!it || (it.kind !== 'iteration' && it.kind !== 'iterationParam'))
    return { skip: 'not an iteration object' };
  const base = it.kind === 'iterationParam' ? 1 : 0;
  if (it.parents.length < base + 2) return { skip: 'iteration needs a preimage and its image' };
  const startIt = it.parents[base], img = byId.get(it.parents[base + 1]);
  if (!img) return { skip: 'iteration: image object missing' };
  const ip = planOf(img, byId);
  if (!ip || ip.skip || !ip.exprTpl) return { skip: 'iteration: image not emittable' };
  if (ip.exprTpl.indexOf('{#' + startIt + '}') < 0)
    return { skip: 'iteration: image does not depend on the preimage (multi-variable?)' };
  let cntTpl = null; const extra = [];
  if (base === 1) {
    const cId = it.parents[0];
    const inBody = (ip.args || []).indexOf(cId) >= 0 || ip.exprTpl.indexOf('{#' + cId + '}') >= 0;
    if (inBody) {
      // GeoGebra rejects an IterationList whose count variable also appears in the body.
      const cp = planOf(byId.get(cId), byId);
      const cv = cp && cp.free && Number.isFinite(cp.free.value) ? cp.free.value : null;
      if (cv == null) return { skip: 'iteration: count appears in the body and is not a constant' };
      cntTpl = fmt(cv);
    } else { cntTpl = R(cId); extra.push(cId); }
  } else {
    const rec = (it._raw && it._raw.rich && it._raw.rich[2314]) || null;
    const n = rec && rec.length >= 20 ? rec.readUInt32LE(16) : null;
    if (!(n > 0)) return { skip: 'iteration: count not decoded (tag 2314 +16)' };
    cntTpl = String(n);
  }
  const fTpl = ip.exprTpl.split('{#' + startIt + '}').join('iv');
  return { fTpl, cntTpl, extra, startIt, args: ip.args || [] };
}

// GeoGebra's IterationList only preserves point/number values.
function listOkStart(o) {
  return !!o && ((typeof isPointish === 'function' && isPointish(o)) ||
    (o.kind === 'free' && !o.coords) || NUM_KINDS.has(o.kind));
}

// GSP iteration -> GeoGebra IterationList.  `startId` is the object the list starts from.
function iterationListPlan(it, byId, startId) {
  const R = id => '{#' + id + '}';
  const c = iterationCore(it, byId);
  if (c.skip) return c;
  if (!listOkStart(byId.get(startId)))
    return { skip: 'iteration: start is not a point/number (would degrade in GeoGebra)' };
  return { elem: 'list',
    exprTpl: 'IterationList(' + c.fTpl + ',iv,{' + R(startId) + '},' + c.cntTpl + ')',
    args: (c.args || []).concat([startId], c.extra),
    warn: bi('GSP 迭代 → IterationList(函数, 变量, 起点, ' + c.cntTpl + ')',
      'GSP iteration -> IterationList(f, iv, start, ' + c.cntTpl + ')') };
}

// t101/t102 = a custom-transformation image.  Parent layout (verified on the five
// user-made truth sketches in ref-ctrl/truth-tools/):
//   [P', X, <definition objects…>, P']      (always parents[0] === parents[last])
//   - P' = the prototype image (the object produced when the transform was defined);
//   - X  = the object the transform is applied to (parents[1]);
//   - P  = the definition's source point, a middle parent that P' 's expression uses.
// Applying the transform replaces P with X in P' 's construction.  Confirmed exactly
// with ct_tf_min.gsp: A centre, B rotated 90°→B', then P→P' = rotate(B, P, 90°) — i.e.
// P' 's expression `Rotate(B,90°,A)` with A substituted by P.
function customXformPlan(o, byId) {
  const ps = o.parents;
  if (ps.length < 4 || ps[0] !== ps[ps.length - 1])
    return { skip: 'custom transform: unexpected parent layout' };
  const pp = planOf(byId.get(ps[0]), byId);
  if (!pp || pp.skip || !pp.exprTpl) return { skip: 'custom transform: prototype not emittable' };
  // Only point-valued prototypes are reconstructed by pure substitution.
  if (pp.elem !== 'point' && pp.elem !== 'text')
    return { skip: 'custom transform: only point-valued prototypes supported' };
  const Xid = ps[1], X = byId.get(Xid);
  let Pid = null;
  for (let i = 2; i < ps.length - 1; i++)
    if (pp.exprTpl.indexOf('{#' + ps[i] + '}') >= 0 && isPointish(byId.get(ps[i]))) { Pid = ps[i]; break; }
  if (Pid == null)
    for (let i = 2; i < ps.length - 1; i++)
      if (pp.exprTpl.indexOf('{#' + ps[i] + '}') >= 0) { Pid = ps[i]; break; }
  if (Pid == null) return { skip: 'custom transform: definition source not referenced' };
  if (!isPointish(byId.get(Pid))) return { skip: 'custom transform: definition source is not a point' };
  const toks = '{#' + Pid + '}';
  const sub = id => pp.exprTpl.split(toks).join('{#' + id + '}');
  const argsOf = extra => [...new Set((pp.args || []).map(a => a === Pid ? Xid : a).concat(extra))];
  const warn = 'custom-transform image: P->X substitution into the prototype';
  // Point preimage: substitute X directly.
  if (isPointish(X))
    return { elem: pp.elem, exprTpl: sub(Xid), args: argsOf([Xid]), warn };
  // Segment / circle preimage: transform its defining points (the pointwise image of an
  // affine transform is the same figure through the images of its defining points).
  const pts = X && (SEG_KINDS.has(X.kind) ? X.parents
    : (CIRC_KINDS.has(X.kind) && X.parents.length >= 2 ? X.parents.slice(0, 2) : null));
  if (pts && pts.length >= 2 && pts.every(id => isPointish(byId.get(id)))) {
    const a = sub(pts[0]), b = sub(pts[1]);
    if (SEG_KINDS.has(X.kind))
      return { elem: 'segment', exprTpl: 'Segment(' + a + ',' + b + ')', args: argsOf(pts), warn };
    return { elem: 'conic', exprTpl: 'Circle(' + a + ',' + b + ')', args: argsOf(pts), warn };
  }
  return { skip: 'custom transform: unsupported preimage kind' };
}

// ---------- planning: IR object -> emitable plan ----------
// plan = { skip: why } | { elem, exprTpl?, args?, free:{xy|value}, label?, warn? }
// exprTpl uses {#id} tokens replaced with final labels.
function planOf(o, byId) {
  const P = o.parents.map(id => byId.get(id)).filter(Boolean);
  const R = id => '{#' + id + '}';
  const skip = why => ({ skip: why });
  const frame = byId.frame, plotted = byId.plotted;
  const toPt = c => frame ? frame.pt(c) : toGgb(c, o._unit);

  switch (o.kind) {
    case 'free':
      if (o.coords) {
        const g = toPt(o.coords);
        const plan = { elem: 'point', free: { xy: g } };
        if (byId.fixedPoints && byId.fixedPoints.has(o.id)) plan.fixed = true;
        return plan;
      }
      {
        const dec = decodedExpr(o);      // free number / parameter: value stored as a constant program
        if (dec) {
          if (!decodedRefsUsable(dec, byId))
            return skip('formula references a non-numeric object by value');
          if (usesX(dec.exprTpl) || (plotted && plotted.has(o.id)))
            return { elem: 'function', exprTpl: dec.exprTpl, args: dec.args };
          const cv = constValue(dec.exprTpl);
          if (cv !== null) return { elem: 'numeric', free: { value: cv } };
          return { elem: 'numeric', exprTpl: dec.exprTpl, args: dec.args };
        }
      }
      if (o._raw && o._raw.rich && o._raw.rich[2311])
        return skip('free object expression (tag 2311) not decodable');
      if (/^[A-Za-z]\d{0,2}$/.test(o.label))
        return { elem: 'numeric', free: { value: 0, assumed: true },
          warn: 'free number "' + o.label + '": value not stored in GSP, assumed 0' };
      if (o.label)
        return { elem: 'text', exprTpl: '"' + o.label.replace(/"/g, "'") + '"' };
      return skip('value-less unlabeled free object (GSP page/origin placeholder)');

    case 'segment':
      if (P.length === 2 && isPointish(P[0]) && isPointish(P[1]))
        return { elem: 'segment', exprTpl: 'Segment(' + R(o.parents[0]) + ',' + R(o.parents[1]) + ')', args: o.parents };
      return skip('segment needs 2 points');
    case 'line2pt':
      if (P.length === 2 && isPointish(P[0]) && isPointish(P[1]))
        return { elem: 'line', exprTpl: 'Line(' + R(o.parents[0]) + ',' + R(o.parents[1]) + ')', args: o.parents };
      return skip('line needs 2 points');
    case 'midpoint':
      if (P.length === 2) return { elem: 'point', exprTpl: 'Midpoint(' + R(o.parents[0]) + ',' + R(o.parents[1]) + ')', args: o.parents };
      if (P.length === 1) {
        // Midpoint(<object>) is only defined for a segment or a conic (its centre).
        // GSP also serialises 1-parent midpoint objects over points/lines; GeoGebra rejects
        // those, so skip them rather than emit an expression that fails to load.
        const et = elemTypeOf(P[0], byId);
        if (et === 'segment' || et === 'conic')
          return { elem: 'point', exprTpl: 'Midpoint(' + R(o.parents[0]) + ')', args: o.parents };
        return skip('midpoint: single parent is not a segment/conic');
      }
      return skip('midpoint needs 1-2 parents');
    case 'circleOn':
    case 'circleRadiusSeg':
    case 'circleRadiusObj': {
      // GSP stores a circle as (center, radius ref); the radius ref may be a point
      // (circle through a point), a segment, or a measure.  GeoGebra's Circle wants
      // Circle(<Point>, <Point>|<Segment>|<Radius Number>), so the centre must be the
      // point parent — which is not always parent 0 (a radius measure can come first).
      if (P.length !== 2) return skip('circle needs 2 parents');
      const a = P[0], b = P[1];
      let cId, rId, rObj;
      if (isPointish(a)) { cId = o.parents[0]; rId = o.parents[1]; rObj = b; }
      else if (isPointish(b)) { cId = o.parents[1]; rId = o.parents[0]; rObj = a; }
      else return skip('circle: no point centre');
      const rp = planOf(rObj, byId);
      if (!rp || rp.skip || !(rp.elem === 'point' || rp.elem === 'segment' || rp.elem === 'numeric'))
        return skip('circle: radius argument is not a point/segment/number');
      return { elem: 'conic', exprTpl: 'Circle(' + R(cId) + ',' + R(rId) + ')', args: [cId, rId],
        warn: (cId === o.parents[1]) ? 'circle centre was the second parent (radius first)' : undefined };
    }
    case 'perpLine': {
      // PerpendicularLine(<Point>, <Line|Segment>) — a point / number / text base is rejected
      // by GeoGebra (GSP does serialise such 1-parent oddities), so guard the base type.
      if (P.length === 2 && isPointish(P[0])) {
        const et = elemTypeOf(P[1], byId);
        if (et === 'line' || et === 'segment')
          return { elem: 'line', exprTpl: 'PerpendicularLine(' + R(o.parents[0]) + ',' + R(o.parents[1]) + ')', args: o.parents };
      }
      return skip('perp line: needs a point and a line/segment base');
    }
    case 'parallelLine':
      // GeoGebra has no "ParallelLine" command: the parallel through a point is Line(<Point>,<Line>).
      if (P.length === 2 && isPointish(P[0]) && !isFunctionObject(P[1])) return { elem: 'line', exprTpl: 'Line(' + R(o.parents[0]) + ',' + R(o.parents[1]) + ')', args: o.parents };
      return skip('parallel line: needs a point and a non-function base');
    case 'angleBisector':
      if (P.length === 3) return { elem: 'line', exprTpl: 'AngleBisector(' + R(o.parents[0]) + ',' + R(o.parents[1]) + ',' + R(o.parents[2]) + ')', args: o.parents };
      return skip('bisector needs 3 parents');
    case 'axis': {
      if (P.length < 1) return skip('axis needs origin');
      // The origin parent can be a non-point (e.g. a function plot's coordsys), which would
      // emit the invalid Line(f, f+(1,0)).  Skip instead of guessing.
      if (!isPointish(P[0])) return skip('axis origin is not a point');
      const O = R(o.parents[0]);
      const d = axisHorizontal(o) ? '(1,0)' : '(0,1)';
      return { elem: 'line', exprTpl: 'Line(' + O + ',' + O + '+' + d + ')', args: [o.parents[0]],
        warn: 'coordinate axis emitted as line through its origin' };
    }
    case 'coordsys':
      return skip('coordinate system (internal; not a GeoGebra object)');
    case 'image': {
      if (!o.dims) return skip('picture without dimensions');
      const u = frame ? frame.uxLen : SCALE;
      const dw = o.dims.w / u, dh = o.dims.h / u;
      // GeoGebra image corners: number 0 = bottom-left, 1 = bottom-right, 2 = top-left
      // (counter-clockwise from lower-left).  Corner 1 sets the width, corner 2 the height.
      if (o.parents.length === 0 && o.matrix) {
        const [a, b, tx, c, d, ty] = o.matrix;   // image-local (u,v) -> sketch px (y-down)
        const W = o.dims.w, H = o.dims.h;
        const bl = toPt({ x: b * H + tx, y: d * H + ty });              // (0,H)
        const br = toPt({ x: a * W + b * H + tx, y: c * W + d * H + ty }); // (W,H)
        const tl = toPt({ x: tx, y: ty });                              // (0,0)
        return { elem: 'image', args: [], imageIndex: o.imageIndex,
          freeCorners: [bl, br, tl], warn: 'GSP free picture at a fixed position' };
      }
      if (o.parents.length === 1 && isPointish(P[0]))
        return { elem: 'image', args: [o.parents[0]], imageIndex: o.imageIndex,
          anchorId: o.parents[0], dw, dh, warn: 'GSP picture anchored on a point' };
      if (o.parents.length === 2 && isPointish(P[0]) && isPointish(P[1]))
        return { elem: 'image', args: o.parents, imageIndex: o.imageIndex,
          corners: o.parents, warn: 'GSP picture between two points' };
      if (o.parents.length === 3 && isPointish(P[0]) && isPointish(P[1]) && isPointish(P[2]))
        return { elem: 'image', args: o.parents, imageIndex: o.imageIndex,
          corners: o.parents, warn: 'GSP picture across three points' };
      return skip('picture: unsupported corner layout');
    }
    case 'plotPoint': {
      if (P.length < 1 || o.params.length < 2) return skip('plot point needs coord sys + (x,y)');
      const cs = coordSysRef(P[0], byId, R);
      if (!cs) return skip('plot point: coordinate system not computable');
      const x = fmt(o.params[0]), y = fmt(o.params[1]);
      // GSP: file_y = originY − y·unitY (y-down file).  GeoGebra y is up, so once the origin has
      // been flipped into GeoGebra coordinates the plot y maps as +y·uy (NOT −; that double-flips).
      return { elem: 'point',
        exprTpl: '(' + cs.ox + ' + (' + x + ')*(' + cs.ux + '), ' + cs.oy + ' + (' + y + ')*(' + cs.uy + '))',
        warn: 'fixed-coordinate plot point in a custom coordinate system' };
    }
    case 'coordPair': {
      if (P.length < 2 || !isPointish(P[0])) return skip('coordinate pair needs point + coord sys');
      const cs = coordSysRef(P[1], byId, R);
      if (!cs) return skip('coordinate pair: coordinate system not computable');
      const xv = '(x(' + R(o.parents[0]) + ') - (' + cs.ox + '))/(' + cs.ux + ')';
      const yv = '(y(' + R(o.parents[0]) + ') - (' + cs.oy + '))/(' + cs.uy + ')';
      return { elem: 'text', exprTpl: '"(" + (' + xv + ') + ", " + (' + yv + ') + ")"',
        warn: 'coordinate-pair readout rendered as dynamic text' };
    }
    case 'intersectLL': {
      // Intersect(<straight>, <straight>): GSP sometimes serialises an intersection whose
      // parent is a point/number/text (bad data or a drifted parent id); GeoGebra rejects
      // Intersect(point, x), so guard both arguments.
      if (P.length === 2) {
        const e0 = elemTypeOf(P[0], byId), e1 = elemTypeOf(P[1], byId);
        // A 2-argument Intersect is valid for straight/straight, straight/conic and
        // conic/conic; only points, numbers and texts are rejected by GeoGebra.
        const bad = e => e === 'numeric' || e === 'text' || e === 'point' || e === 'locus';
        if (!bad(e0) && !bad(e1))
          return { elem: 'point', exprTpl: 'Intersect(' + R(o.parents[0]) + ',' + R(o.parents[1]) + ')', args: o.parents };
      }
      return skip('intersect: arguments must not be points/numbers/texts');
    }
    case 'intersectLC1': case 'intersectLC2': {
      if (P.length === 2) {
        const e0 = elemTypeOf(P[0], byId), e1 = elemTypeOf(P[1], byId);
        const bad = e => e === 'numeric' || e === 'text' || e === 'locus';
        // Accept any pairing that involves a path/conic object; GeoGebra's indexed
        // Intersect also handles conic-conic.  Reject numbers/texts (never valid here).
        if (!bad(e0) && !bad(e1) && (e0 === 'conic' || e1 === 'conic')) {
          const idx = o.kind === 'intersectLC1' ? 1 : 2;
          return { elem: 'point', exprTpl: 'Intersect(' + R(o.parents[0]) + ',' + R(o.parents[1]) + ',' + idx + ')', args: o.parents,
            warn: 'line-circle root ' + idx + ' (index form unverified)' };
        }
      }
      return skip('line-circle intersect: needs a conic and no numbers/texts');
    }
    case 'intersectCC1': case 'intersectCC2': {
      if (P.length === 2 && elemTypeOf(P[0], byId) === 'conic' && elemTypeOf(P[1], byId) === 'conic') {
        const idx = o.kind === 'intersectCC1' ? 1 : 2;
        return { elem: 'point', exprTpl: 'Intersect(' + R(o.parents[0]) + ',' + R(o.parents[1]) + ',' + idx + ')', args: o.parents,
          warn: 'circle-circle root ' + idx + ' (index form unverified)' };
      }
      return skip('circle-circle intersect: both parents must be conics');
    }
    case 'pointOnPath': {
      if (P.length < 1) return skip('point-on-path needs parent');
      const path = P[0], t = (o.params && o.params.length) ? o.params[0] : null;
      // straight of any kind (segment/line/perp/parallel/bisector)
      if (path && (SEG_KINDS.has(path.kind) || LINE_KINDS.has(path.kind))) {
        // A point on a *segment* carries the segment's own fraction, so emit it as a real
        // path point: GeoGebra then keeps it constrained to (and animatable along) the
        // segment.  For lines / derived straights GSP's φ is relative to a reference pair
        // that need not be the path's own defining points, so the coordinate form is used.
        if (SEG_KINDS.has(path.kind)) {
          // Seed the point's position with <coords> instead of a parameter: a free
          // path point stays changeable, so an animate button can act on it (see
          // gspPosXY).  Keep the parameterised form only when the position is
          // unknown — geometry stays exact, it just cannot be animated.
          const xy = (t !== null) ? gspPosXY(o, byId, 0) : null;
          if (xy) return { elem: 'point', exprTpl: 'Point(' + R(path.id) + ')',
            args: [path.id], pathXY: toPt(xy) };
          if (t !== null) return { elem: 'point', exprTpl: 'Point(' + R(path.id) + ',' + fmt(t) + ')',
            args: [path.id], noAnim: true, warn: 'point on segment: position not computable, kept fixed' };
          // No stored parameter at all: keep the point on the segment and leave the
          // initial position to GeoGebra (same policy as a one-parameter circle point).
          return { elem: 'point', exprTpl: 'Point(' + R(path.id) + ')', args: [path.id],
            warn: 'point on segment without a stored parameter (position left to GeoGebra)' };
        }
        if (t !== null) {
          // Free point on the line: always emit `Point(line)` so GeoGebra keeps it
          // constrained to (and draggable along) the line.  Seed the position with <coords>
          // when it can be computed; otherwise leave the initial position to GeoGebra
          // (same policy as a one-parameter circle point).  GSP's φ is relative to a
          // reference pair that need not be the path's own defining points, so it is not
          // used as the parameter.
          const xy = gspPosXY(o, byId, 0);
          return { elem: 'point', exprTpl: 'Point(' + R(path.id) + ')',
            args: [path.id], ...(xy ? { pathXY: toPt(xy) } : {}),
            warn: xy ? bi('路径上的点（' + path.kind + '）→ 可沿路径拖动', 'point on ' + path.kind + ' as free-on-path point')
              : bi('路径上的点（' + path.kind + '）：初值交给 GeoGebra', 'point on ' + path.kind + ': initial position left to GeoGebra') };
        }
        return { elem: 'point', exprTpl: 'Point(' + R(path.id) + ')', args: [path.id],
          warn: 'point on line without a stored parameter (position left to GeoGebra)' };
      }
      // polygon boundary: GSP stores offset = edgeIndex + φ (gPolygon.mapOffsetToPoint);
      // GeoGebra's polygon path parameter is (edgeIndex + φ)/n, n = vertex count.
      if (path && path.kind === 'polygon' && t !== null && path.parents.length >= 3) {
        const xy = gspPosXY(o, byId, 0);
        if (xy) return { elem: 'point', exprTpl: 'Point(' + R(path.id) + ')',
          args: [path.id], pathXY: toPt(xy), warn: 'point on polygon boundary as free-on-path point' };
        return { elem: 'point', exprTpl: 'Point(' + R(path.id) + ',' + fmt(t / path.parents.length) + ')',
          args: [path.id], noAnim: true, warn: 'point on polygon boundary (offset/n)' };
      }
      // transformed path: affine images preserve the fraction φ (segments) and
      // the offset (polygons), and GeoGebra's Point(path, t) uses the same segment
      // fraction / polygon (offset/n) parameter.
      if (path && XFORM_KINDS.has(path.kind)) {
        let cur = path, g = 0;
        while (cur && XFORM_KINDS.has(cur.kind) && g++ < 16) cur = byId.get(cur.parents[0]);
        if (cur && cur.kind === 'segment' && t !== null) {
          return { elem: 'point', exprTpl: 'Point(' + R(path.id) + ',' + fmt(t) + ')',
            args: [path.id], noAnim: true, warn: 'point on transformed segment via path parameter' };
        }
        if (cur && cur.kind === 'polygon' && t !== null && cur.parents.length >= 3) {
          return { elem: 'point', exprTpl: 'Point(' + R(path.id) + ',' + fmt(t / cur.parents.length) + ')',
            args: [path.id], noAnim: true, warn: 'point on transformed polygon (offset/n)' };
        }
        // transformed circle / straight / polygon without a usable parameter: the image is
        // still the same kind of path, so keep the point on it and leave the initial
        // position to GeoGebra (same policy as a one-parameter circle point).
        if (cur && (CIRC_KINDS.has(cur.kind) || SEG_KINDS.has(cur.kind) || LINE_KINDS.has(cur.kind) ||
            (cur.kind === 'polygon' && cur.parents.length >= 3))) {
          return { elem: 'point', exprTpl: 'Point(' + R(path.id) + ')', args: [path.id],
            warn: bi('变换后对象（' + cur.kind + '）上的点：初值交给 GeoGebra', 'point on transformed ' + cur.kind + ': initial position left to GeoGebra') };
        }
      }
      // circle path: the two-parameter form is a unit direction (cos,sin) in a y-up frame
      // (see gspPosXY).  Emit a real free-on-path point — Point(circle) + <coords> — so it
      // stays constrained to (and animatable along) the circle.  When the position is not
      // computable (unresolvable centre/radius, or the one-parameter form whose meaning is
      // not decoded) keep the relation as a bare Point(circle) and leave the initial
      // parameter to GeoGebra rather than guess.
      if (path && CIRC_KINDS.has(path.kind) && path.parents.length === 2) {
        const ps = o.params || [];
        const n = ps.length >= 2 ? Math.hypot(ps[0], ps[1]) : 0;
        const unitDir = ps.length >= 2 && n > 0.9 && n < 1.1;
        const xy = unitDir ? gspPosXY(o, byId, 0) : null;
        if (xy) return { elem: 'point', exprTpl: 'Point(' + R(path.id) + ')',
          args: [path.id], pathXY: toPt(xy), warn: 'point on circle as free-on-path point' };
        return { elem: 'point', exprTpl: 'Point(' + R(path.id) + ')', args: [path.id],
          warn: unitDir
            ? 'point on circle: position not computable (initial position left to GeoGebra)'
            : 'point on circle: stored parameter form not decodable (initial position left to GeoGebra)' };
      }
      // function plot (t72): the plotted function itself is a Path in GeoGebra, so emit
      // `Point(f)` — the point stays constrained to the graph and is draggable along it.
      // Seed the position from the plot's x-domain fraction when it can be resolved;
      // otherwise leave the initial position to GeoGebra (same policy as circle points).
      if (path && path.srcType === 72) {
        const fn = path.parents && path.parents[0];
        if (fn == null) return skip('point on function plot without a function parent');
        // Seed the initial position from the plot's x-domain fraction and the function
        // value, so Point(f) starts exactly where the sketch shows it.
        const fnPlan = byId.get(fn) ? planOf(byId.get(fn), byId) : null;
        const dom = plotDomain(path);
        let xy = null;
        if (fnPlan && fnPlan.exprTpl && dom && t !== null &&
            Number.isFinite(dom[0]) && Number.isFinite(dom[1])) {
          const x0 = dom[0] + t * (dom[1] - dom[0]);
          const y0 = evalConstExpr(fnPlan.exprTpl, x0);
          if (y0 !== null) xy = { x: x0, y: y0 };
        }
        return { elem: 'point', exprTpl: 'Point(' + R(fn) + ')', args: [fn],
          ...(xy ? { pathXY: xy } : {}),
          warn: 'point on function plot (free on the graph)' };
      }
      // A locus is *not* a Path in GeoGebra: `Point(<locus>)` makes GeoGebra 5.4 raise its
      // error dialog (verified by prefix bisection on a real sketch — the first failing object
      // is the "point on locus", while the Locus itself loads fine; making the mover animatable
      // does not help either).  Skip rather than emit a command GeoGebra rejects.
      if (path && path.kind === 'locus')
        return skip('point on a locus: GeoGebra has no point on a locus (path types only)');
      // arc paths: the object is itself a Path in GeoGebra, so keep the point constrained to it.
      // The stored parameter lives in GSP's own arc frame (which does not match GeoGebra's), so
      // leave the initial position to GeoGebra — the same policy as a one-parameter circle point.
      if (path && (path.kind === 'arc' || path.kind === 'arcCenter' || path.kind === 'arc3Points'))
        return { elem: 'point', exprTpl: 'Point(' + R(path.id) + ')', args: [path.id],
          warn: bi('路径上的点（' + path.kind + '）：初值交给 GeoGebra', 'point on ' + path.kind + ': initial position left to GeoGebra') };
      // A point "on" an intersection object (t98) is on the function graph that produced it.
      if (path && path.kind === 'curveIntersect') {
        const fp = (path.parents || []).map(id => byId.get(id)).find(p => p && p.srcType === 72);
        const fn = fp && fp.parents && fp.parents[0];
        if (fn != null) return { elem: 'point', exprTpl: 'Point(' + R(fn) + ')', args: [fn],
          warn: 'point on the function graph through an intersection (t98 host)' };
      }
      return skip('point on unsupported path (falls back nowhere)');
    }
    case 'translateImage': {
      // Translate(<object>, Vector(<Point>,<Point>)): the object must be translatable and both
      // vector ends must be points.  GSP also serialises e.g. Translate(<number|text>, …) and
      // Vector(<point>, <segment>), which GeoGebra rejects, so guard the argument types.
      if (P.length === 3) {
        const eo = elemTypeOf(P[0], byId);
        const e1 = elemTypeOf(P[1], byId), e2 = elemTypeOf(P[2], byId);
        if (isGeomElem(eo) && e1 === 'point' && e2 === 'point')
          return { elem: elemTypeOf(o, byId),
            exprTpl: 'Translate(' + R(o.parents[0]) + ',Vector(' + R(o.parents[1]) + ',' + R(o.parents[2]) + '))',
            args: o.parents };
      }
      return skip('translate: needs a translatable object and two point vector ends');
    }
    case 'rotateImage':
      if (P.length === 2 && o.params.length >= 3 && isGeomElem(elemTypeOf(P[0], byId)) &&
          elemTypeOf(P[1], byId) === 'point')
        return { elem: elemTypeOf(o, byId),
          exprTpl: 'Rotate(' + R(o.parents[0]) + ',' + fmt(rotateAngleDeg(o)) + '\u00B0,' + R(o.parents[1]) + ')',
          args: o.parents };
      return skip('rotate: needs a geometric preimage and a point centre');
    case 'dilateImage':
      if (P.length === 2 && o.params.length >= 1 && isGeomElem(elemTypeOf(P[0], byId)) &&
          elemTypeOf(P[1], byId) === 'point')
        return { elem: elemTypeOf(o, byId),
          exprTpl: 'Dilate(' + R(o.parents[0]) + ',' + fmt(o.params[0]) + ',' + R(o.parents[1]) + ')',
          args: o.parents };
      return skip('dilate: needs a geometric preimage and a point centre');
    case 'markedAngleRotate':
      // MarkedAngleRotation(center, A, B, C): rotate by the (dynamic) angle ∠ABC.
      if (P.length === 5)
        return { elem: elemTypeOf(o, byId),
          exprTpl: 'Rotate(' + R(o.parents[0]) + ',Angle(' + R(o.parents[2]) + ',' + R(o.parents[3]) +
            ',' + R(o.parents[4]) + '),' + R(o.parents[1]) + ')',
          args: o.parents };
      return skip('marked-angle rotation needs preimage+center+A+B+C');
    case 'segRatioDilate':
      // Dilation2S(center, numSeg, denomSeg): scale = |numSeg| / |denomSeg|.
      if (P.length === 4)
        return { elem: elemTypeOf(o, byId),
          exprTpl: 'Dilate(' + R(o.parents[0]) + ',Length(' + R(o.parents[2]) + ')/Length(' + R(o.parents[3]) +
            '),' + R(o.parents[1]) + ')',
          args: o.parents };
      return skip('segment-ratio dilation needs preimage+center+numSeg+denomSeg');
    case 'measuredAngleRotate': {
      // MeasuredAngleRotation(center, measure): rotate by the value of an angle
      // measure (t41 angle / t120 angle value, possibly wrapped in a t48 label).
      if (P.length !== 3) return skip('measured-angle rotation needs preimage+center+measure');
      if (!isGeomElem(elemTypeOf(P[0], byId)))
        return skip('measured-angle rotation preimage is not a geometric object');
      const mk = byId.get(o.parents[2]);
      const tri = angleTriple(mk, byId);
      if (tri) return { elem: elemTypeOf(o, byId),
        exprTpl: 'Rotate(' + R(o.parents[0]) + ',Angle(' + tri.map(R).join(',') + '),' + R(o.parents[1]) + ')',
        args: [o.parents[0], o.parents[1]].concat(tri),
        warn: 'rotation by a measured angle (direction from Angle(A,B,C))' };
      // The marker's own tag-2311 program is the marked angle itself. GSP stores
      // angles in radians and GeoGebra also interprets a bare number in an angle
      // context as radians, so the decoded value is used directly.
      const dec = decodedExpr(mk);
      if (dec && !usesX(dec.exprTpl)) return { elem: elemTypeOf(o, byId),
        exprTpl: 'Rotate(' + R(o.parents[0]) + ',' + dec.exprTpl + ',' + R(o.parents[1]) + ')',
        args: [o.parents[0], o.parents[1]].concat(dec.args),
        warn: 'rotation by marked angle (tag 2311 decoded; value used as radians)' };
      return skip('measured angle value not decodable (tag 2311)');
    }
    case 'markedRatioDilate': {
      // DilationMR(center, ratioMeasure): scale by a measured value. The marker is a
      // SimpleMeasure — a t47 ratio, a marked number (tag 2311), or an ordinary
      // measurement (Length/Distance/Angle/…).  The center must be a point, otherwise
      // the object is not a DilationMR (some binary t33 records are look-alikes).
      if (P.length !== 3) return skip('marked-ratio dilation needs preimage+center+ratio');
      if (!isGeomElem(elemTypeOf(P[0], byId)))
        return skip('marked-ratio dilation preimage is not a geometric object');
      const center = byId.get(o.parents[1]);
      if (!isPointish(center)) return skip('marked-ratio dilation center is not a point');
      const mk = byId.get(o.parents[2]);
      const v = markerNumeric(mk, byId);
      if (v) {
        // A t47 ratio measure is emitted as its own numeric object, so reference it
        // rather than duplicating the expression.
        if (v.src && v.src.srcType === 47)
          return { elem: elemTypeOf(o, byId),
            exprTpl: 'Dilate(' + R(o.parents[0]) + ',' + R(v.src.id) + ',' + R(o.parents[1]) + ')',
            args: [o.parents[0], o.parents[1], v.src.id],
            warn: 'dilation by a measured ratio' };
        return { elem: elemTypeOf(o, byId),
          exprTpl: 'Dilate(' + R(o.parents[0]) + ',' + v.exprTpl + ',' + R(o.parents[1]) + ')',
          args: [o.parents[0], o.parents[1]].concat(v.args),
          warn: 'dilation by a measured value (scale = marker value)' };
      }
      return skip('marked-ratio value not decodable (tag 2311)');
    }
    case 'implicitRotate': {
      // t21 is NOT a rotation: it is a PolarTranslation (verified 2026-10-02 by
      // unhide + render ground truth; see HANDOFF.md).  tag-2003 layout:
      //   +4  p0 = -sinθ     +12 p1 = cosθ     +32 d1 = translation distance (file units)
      // The cached angle at +20 may be degrees OR radians and is unreliable, so θ is
      // derived from (p0,p1).  In GSP's y-down frame the image is
      // parent + d1·(cosθ, −sinθ).  d1 is a length in the same file units as point
      // coordinates, so it is mapped through the SAME scale as a coordinate delta
      // (frame inverse-matrix, or /SCALE with the y-flip) — not used verbatim.
      if (P.length !== 1) return skip('polar translation needs exactly one parent');
      {
        const et0 = elemTypeOf(P[0], byId);
        if (!isGeomElem(et0))
          return skip('polar translation: preimage is not a translatable object');
      }
      const raw = o._raw && o._raw.paramRaw;
      const p0 = (o.params || [])[0], p1 = (o.params || [])[1];
      const d1 = raw && raw.length >= 40 ? raw.readDoubleLE(32) : NaN;
      if (!Number.isFinite(p0) || !Number.isFinite(p1) || !Number.isFinite(d1))
        return skip('polar translation needs (p0,p1,d1) from tag 2003');
      const th = Math.atan2(-p0, p1);
      // d1 is a distance in GSP's file (sketch-pixel) units — the same units as point
      // coordinates — so it must pass through the same scale as a coordinate delta:
      // (cosθ, −sinθ) in y-down file space, then the frame (or SCALE) mapping.
      const ddx = d1 * Math.cos(th), ddy = -d1 * Math.sin(th);
      const g = frame ? frame.disp(ddx, ddy) : toGgb({ x: ddx, y: ddy }, o._unit);
      return { elem: elemTypeOf(o, byId),
        exprTpl: 'Translate(' + R(o.parents[0]) + ',Vector((' + fmt(g.x) + ',' + fmt(g.y) + ')))',
        args: [o.parents[0]],
        warn: 'polar translation (t21): Translate by a fixed vector' };
    }
    case 'fixedAngleMarkedDistance': {
      // t24 = Translator "FixedAngleMarkedDistance" (verified 2026-10-03 with user
      // control sketches: .htm = Translation/FixedAngle/MarkedDistance(pre,dist,θ);
      // .gsp = 2 parents [preimage, distanceValue] + params (-sinθ, cosθ, θ)).
      // image = pre + v·(cosθ, −sinθ) in the y-down file frame, where v is the marked
      // distance in file units.  The distance parent is emitted as a GeoGebra numeric
      // whose value is already in GeoGebra units (the same scale as the coordinates),
      // so the offset is N·(unit direction mapped to GGB) — N is used verbatim, with
      // no extra SCALE factor, exactly like the measure object itself.
      if (P.length !== 2) return skip('fixed-angle marked-distance translation needs preimage+distance');
      const fp0 = (o.params || [])[0], fp1 = (o.params || [])[1];
      if (!Number.isFinite(fp0) || !Number.isFinite(fp1) || Math.hypot(fp0, fp1) < 0.5)
        return skip('fixed-angle marked-distance translation: fixed angle not stored');
      const v = markerNumeric(byId.get(o.parents[1]), byId);
      if (!v) return skip('fixed-angle marked-distance value not decodable (tag 2311)');
      // A non-similarity sketch frame would scale the direction and the marked length
      // by different factors; only attempt those when the frame is (near) uniform.
      if (frame && Math.abs(frame.uxLen / frame.uyLen - 1) > 0.05)
        return skip('fixed-angle marked-distance translation under an anisotropic sketch frame');
      const fth = Math.atan2(-fp0, fp1);
      const dir = frame ? frame.disp(Math.cos(fth), -Math.sin(fth))
                        : toGgb({ x: Math.cos(fth), y: -Math.sin(fth) }, o._unit);
      const nrm = Math.hypot(dir.x, dir.y);
      if (!(nrm > 0)) return skip('fixed-angle marked-distance translation: degenerate direction');
      const cx = dir.x / nrm, cy = dir.y / nrm;
      return { elem: elemTypeOf(o, byId),
        exprTpl: 'Translate(' + R(o.parents[0]) + ',(' + v.exprTpl + ')*Vector((' +
          fmt(cx) + ',' + fmt(cy) + ')))',
        args: [o.parents[0]].concat(v.args),
        warn: 'fixed-angle marked-distance translation (t24): Translate by a measured distance' };
    }
    case 'unitX':
      if (o.params.length >= 1) {
        const org = unitPointOrigin(o, byId);
        const u = frame ? frame.uxLen : SCALE;
        if (org != null && isPointish(byId.get(org)))
          return { elem: 'point', exprTpl: '(' + R(org) + ') + (' + fmt(o.params[0] / u) + ',0)', args: [org] };
      }
      return skip('unit point needs origin+dx');
    case 'offsetPoint':
      if (P.length >= 1 && isPointish(P[0]) && o.params.length >= 2)
        return { elem: 'point',
          exprTpl: '(' + R(o.parents[0]) + ') + (' + fmt(o.params[0] / SCALE) + ',' + fmt(-o.params[1] / SCALE) + ')',
          args: [o.parents[0]], warn: 'offset point (t17): direction convention assumed y-down' };
      return skip('offset point needs parent + (dx,dy)');
    case 'squareUnitY':
    case 'rectUnitY':
      {
        const p0 = byId.get(o.parents[0]);
        // The parent may be a function plot (t72); its own coordinate system supplies the unit.
        if (p0 && p0.srcType === 72) {
          const cs = (p0.parents || []).map(id => byId.get(id)).find(q => q && q.srcType === 61);
          const yax = cs && cs.parents && cs.parents.length >= 2 ? byId.get(cs.parents[1]) : null;
          const unit = yax && yax.parents && yax.parents[1] != null ? yax.parents[1] : null;
          if (unit != null) return { elem: 'point', exprTpl: R(unit), args: [unit],
            warn: 'unit point of the plot coordinate system' };
        }
        const org = unitPointOrigin(o, byId);
        const s = unitScaleOf(o, byId, 0);
        if (org != null && isPointish(byId.get(org)) && s != null) {
          const u = frame ? frame.uyLen : SCALE;
          return { elem: 'point', exprTpl: '(' + R(org) + ') + (0,' + fmt(s / u) + ')', args: [org] };
        }
      }
      return skip('vertical unit point needs origin+scale');
    case 'foot':
      if (P.length === 2) return { elem: 'point', exprTpl: 'Foot(' + R(o.parents[0]) + ',' + R(o.parents[1]) + ')', args: o.parents };
      return skip('foot needs point+line');
    case 'reflectImage': {
      if (P.length !== 2) return skip('reflection needs preimage+mirror');
      const pre = P[0], mir = P[1];
      if (!isGeomElem(elemTypeOf(pre, byId)))
        return skip('reflection preimage is not a geometric object');
      // The mirror may be a line (used directly — including affine images of lines),
      // a segment (use its supporting line, incl. transformed segments),
      // or a point (central reflection).
      const mt = elemTypeOf(mir, byId);
      if (isPointish(mir))
        return { elem: elemTypeOf(pre, byId),
          exprTpl: 'Reflect(' + R(o.parents[0]) + ',' + R(o.parents[1]) + ')', args: o.parents };
      // Reflection in a circle = inversion.  GSP's Reflect accepts a circle mirror
      // just like GeoGebra's Reflect(<Object>, <Circle>), so map it straight through.
      if (mt === 'conic')
        return { elem: elemTypeOf(pre, byId),
          exprTpl: 'Reflect(' + R(o.parents[0]) + ',' + R(o.parents[1]) + ')', args: o.parents,
          warn: 'reflection in a circle (inversion)' };
      if (mt === 'line' && (LINE_KINDS.has(mir.kind) || XFORM_KINDS.has(mir.kind)))
        return { elem: elemTypeOf(pre, byId),
          exprTpl: 'Reflect(' + R(o.parents[0]) + ',' + R(o.parents[1]) + ')', args: o.parents };
      const ref = straightRef(mir, byId, R);
      if (ref)
        return { elem: elemTypeOf(pre, byId),
          exprTpl: 'Reflect(' + R(o.parents[0]) + ',Line(' + ref.p1 + ',' + ref.p2 + '))',
          args: [o.parents[0]].concat(ref.ids) };
      return skip('reflection mirror unsupported');
    }
    case 'arc': {
      // GSP arc = a circle arc between two points → GeoGebra Arc(<Conic>, <Point>, <Point>).
      // The conic may itself be an affine image of a circle, so test the parent's plan.
      if (P.length === 3 && isPointish(P[1]) && isPointish(P[2])) {
        const cp = planOf(P[0], byId);
        if (cp && !cp.skip && cp.elem === 'conic')
          return { elem: 'conic', exprTpl: 'Arc(' + R(o.parents[0]) + ',' + R(o.parents[1]) + ',' + R(o.parents[2]) + ')',
            args: o.parents, warn: 'arc of a circle' };
      }
      return skip('arc needs conic + 2 points');
    }
    case 'arcCenter': {
      // t80 = [centre, P1, P2]: an arc of the circle centred at parents[0], from P1 to P2
      // (probe: parents[0] is equidistant from P1/P2 -> it is the centre).  GeoGebra's
      // CircularArc(M,A,B) is exactly "arc with centre M between A and B".
      if (P.length === 3 && P.every(isPointish))
        return { elem: 'conic', exprTpl: 'CircularArc(' + o.parents.map(R).join(',') + ')', args: o.parents,
          warn: 'arc of a circle centred at its first parent (t80)' };
      return skip('centred arc needs centre + 2 points');
    }
    case 'arc3Points': {
      // t81 = the GSP "arc through three points" tool, parents [start, through, end] in
      // selection order.  GeoGebra's CircumcircularArc(A,B,C) is the arc from A to C
      // through B — the same construction.
      if (P.length === 3 && P.every(isPointish))
        return { elem: 'conic', exprTpl: 'CircumcircularArc(' + o.parents.map(R).join(',') + ')', args: o.parents,
          warn: 'arc through three points (t81)' };
      return skip('arc through three points needs 3 points');
    }
    case 'polygon': {
      if (P.length < 3) return skip('polygon needs >=3 vertices');
      if (!P.every(isPointish)) return skip('polygon vertices must all be points');
      return { elem: 'polygon', exprTpl: 'Polygon(' + o.parents.map(R).join(',') + ')', args: o.parents };
    }
    case 'locus': {
      // t35 = Sampler/gPointLocus.  GSP serialises the parents as
      //   [tracedPoint, moverPath, moverPoint, ...dependency closure..., tracedPoint]
      // (the Sampler constructor is (movePoint, movePath, traceGObj) and its toString is
      // "Locus of trace as move moves"; the binary order is the reverse, as verified on
      // the corpus: mover = parents[2] is a point-on-path whose host is parents[1], and
      // parents[0] transitively depends on it in 2,516 / 3,114 cases).  GeoGebra's
      // equivalent is Locus(<traced Q>, <mover P on an object>).
      if (P.length < 3) return skip('locus needs traced + path + mover');
      const traced = P[0], mover = P[2];
      if (!isPointish(traced)) return skip('locus: traced object is not a point');
      if (isFreePathPoint(traced, byId))
        return skip('locus: traced point is a free point on a path');
      if (!mover || mover.kind !== 'pointOnPath' || mover.parents[0] !== o.parents[1])
        return skip('locus: mover is not a point on its stated path');
      if (o.parents.some(p => { const q = byId.get(p); return q && q.srcType === 35; }))
        return skip('locus of a locus');
      if (!dependsOn(o.parents[0], o.parents[2], byId))
        return skip('locus: traced point does not depend on the mover');
      return { elem: 'locus', exprTpl: 'Locus(' + R(o.parents[0]) + ',' + R(o.parents[2]) + ')',
        args: [o.parents[0], o.parents[2]], warn: 'locus (Sampler): Locus(traced, mover)' };
    }
    case 'angleMeasure':
    case 'angle':
      if (P.length === 3 && P.every(isPointish))
        return { elem: 'numeric', exprTpl: 'Angle(' + R(o.parents[0]) + ',' + R(o.parents[1]) + ',' + R(o.parents[2]) + ')', args: o.parents };
      return skip('angle needs 3 points');
    case 'angleValue':
      if (P.length === 1 && NUM_KINDS.has(P[0].kind))
        return { elem: 'numeric', exprTpl: R(o.parents[0]), args: o.parents };
      return skip('angle value needs angle parent');
    case 'measureLengthSeg':
      if (P.length === 1) return { elem: 'numeric', exprTpl: 'Length(' + R(o.parents[0]) + ')', args: o.parents };
      return skip('length measure needs segment');
    case 'measureDistance':
      if (P.length === 1) return { elem: 'numeric', exprTpl: 'Length(' + R(o.parents[0]) + ')', args: o.parents };
      if (P.length === 2 && P.every(isPointish))
        return { elem: 'numeric', exprTpl: 'Distance(' + R(o.parents[0]) + ',' + R(o.parents[1]) + ')', args: o.parents };
      return skip('distance measure: unsupported parents');
    case 'measureDistPtLine': {
      // SimpleMeasure mT3 = distance from a point to a line/segment.  GeoGebra's
      // Distance wants the point first: Distance(<Point>, <Object>).
      if (P.length === 2) {
        const a = P[0], b = P[1];
        let pt, ln;
        if (isPointish(a) && !isPointish(b)) { pt = o.parents[0]; ln = o.parents[1]; }
        else if (isPointish(b) && !isPointish(a)) { pt = o.parents[1]; ln = o.parents[0]; }
        else return skip('point-line distance: ambiguous parents');
        return { elem: 'numeric', exprTpl: 'Distance(' + R(pt) + ',' + R(ln) + ')', args: [pt, ln] };
      }
      return skip('point-line distance needs 2 parents');
    }
    case 'measureCoordDistance': {
      // SimpleMeasure mT15 = sqrt(((Ax-Bx)/ux)^2 + ((Ay-By)/uy)^2).
      if (P.length === 3 && isPointish(P[0]) && isPointish(P[1])) {
        const cs = coordSysRef(P[2], byId, R);
        if (cs) {
          const A = R(o.parents[0]), B = R(o.parents[1]);
          return { elem: 'numeric',
            exprTpl: 'sqrt(((x(' + A + ')-x(' + B + '))/(' + cs.ux + '))^2 + ((y(' + A + ')-y(' + B + '))/(' + cs.uy + '))^2)',
            args: o.parents };
        }
      }
      return skip('coordinate distance needs 2 points + coordinate system');
    }
    case 'measureSlope':
      if (P.length >= 1) return { elem: 'numeric', exprTpl: 'Slope(' + R(o.parents[0]) + ')', args: [o.parents[0]] };
      return skip('slope measure needs line/segment');
    case 'measurePerimeter':
      if (P.length === 1) return { elem: 'numeric', exprTpl: 'Perimeter(' + R(o.parents[0]) + ')', args: o.parents };
      return skip('perimeter needs 1 parent');
    case 'measureCircumference':
      if (P.length === 1) return { elem: 'numeric', exprTpl: 'Circumference(' + R(o.parents[0]) + ')', args: o.parents };
      return skip('circumference needs 1 parent');
    case 'measureArea':
      if (P.length === 1) return { elem: 'numeric', exprTpl: 'Area(' + R(o.parents[0]) + ')', args: o.parents };
      return skip('area needs 1 parent');
    case 'measureRadius':
      if (P.length === 1) return { elem: 'numeric', exprTpl: 'Radius(' + R(o.parents[0]) + ')', args: o.parents };
      return skip('radius needs 1 parent');
    case 'measureArcAngle':
      if (P.length === 1) return { elem: 'numeric', exprTpl: 'Angle(' + R(o.parents[0]) + ')', args: o.parents };
      return skip('arc angle needs 1 parent');
    case 'measureArcLength':
      if (P.length === 1) return { elem: 'numeric', exprTpl: 'Length(' + R(o.parents[0]) + ')', args: o.parents };
      return skip('arc length needs 1 parent');
    case 'pathParam': {
      // t94 = a point's relative position along its host path (PointOnObject).  The
      // dominant form is [point-on-path, its own path]; for a segment / polygon this
      // equals GeoGebra's PathParameter ∈ [0,1] (GSP PointOnStraight.Constrain gives
      // p = (x1,y1) + φ·((x2,y2)-(x1,y1)); the JSP sample writes `Point on object(seg, φ)`,
      // and GeoGebra documents PathParameter(Segment AB) = φ(X,A,B)).  Circles are left
      // out because their angle convention is not verified.
      const p0 = P[0], p1 = P[1];
      if (p0 && p0.kind === 'pointOnPath' && p0.parents && p1 && p0.parents[0] === p1.id) {
        const base = straightBaseKind(p1, byId, 0);
        if (base === 'segment' || base === 'polygon' || p1.kind === 'polygon')
          return { elem: 'numeric', exprTpl: 'PathParameter(' + R(p0.id) + ')', args: [p0.id],
            warn: 'point position along its path (PathParameter)' };
      }
      // Cross-host: the point is measured against a *different* straight.  GSP's
      // PointOnStraight.mapPointToHost projects the point onto that straight's line and,
      // for a segment (myStraightType 0), clamps to its endpoints; the value is that same
      // relative location.  Emit the projection parametre, clamped for segments (a point
      // on a segment always has a parametre in [0,1], so this matches GSP's Constrain).
      // Verified structural cases: `Sample` #13 = a free endpoint of its segment (→0);
      // `多边形(蚂蚁制作)` #4/#9 measure against a *circle* instead (skipped: angle convention).
      if (p0 && isPointish(p0) && p1) {
        const base = straightBaseKind(p1, byId, 0);
        if (base === 'segment' || base === 'line2pt') {
          const ref = straightRef(p1, byId, R);
          if (ref) {
            const X = R(o.parents[0]), A = ref.p1, B = ref.p2;
            const proj = '((x(' + X + ')-x(' + A + '))*(x(' + B + ')-x(' + A + ')) + (y(' + X + ')-y(' + A + '))*(y(' + B + ')-y(' + A + ')))/'
              + '((x(' + B + ')-x(' + A + '))^2 + (y(' + B + ')-y(' + A + '))^2)';
            // GeoGebra command names are case-sensitive in XML: it is Min/Max, not min/max.
            const tpl = base === 'segment' ? 'Min(1, Max(0, ' + proj + '))' : proj;
            return { elem: 'numeric', exprTpl: tpl, args: [o.parents[0]].concat(ref.ids),
              warn: 'point position mapped onto another straight (t94 projection)' };
          }
        }
      }
      return skip('point-position measure: unsupported host');
    }
    case 'pointAtParam': {
      // t95 = a point on a path at the parameter given by the other parent.  Verified with
      // 滑块变速.gsp and 可控虫子(inRm).gsp: parents are [value, path] (e.g. [t94 path
      // position of Q on one segment, another segment]) and the image is the point on
      // <path> at <value>.  Segment paths are exact (GeoGebra's segment parameter =
      // GSP's φ ∈ [0,1]).  For other paths (polygon/circle/arc/locus) the object is still
      // a Path in GeoGebra and Point(path, t) keeps the point on it, so we emit the same
      // form — the initial position along the path may differ, the same policy as a
      // one-parameter circle point.
      if (P.length !== 2) return skip('point at a parameter needs a value + a path');
      const PATHY = x => x && (SEG_KINDS.has(x.kind) || LINE_KINDS.has(x.kind) || CIRC_KINDS.has(x.kind) ||
        x.kind === 'arc' || x.kind === 'arcCenter' || x.kind === 'arc3Points' ||
        x.kind === 'locus' || x.kind === 'polygon');
      let pathId = null, valObj = null;
      if (PATHY(P[1]) && !PATHY(P[0])) { pathId = o.parents[1]; valObj = P[0]; }
      else if (PATHY(P[0]) && !PATHY(P[1])) { pathId = o.parents[0]; valObj = P[1]; }
      else return skip('point at a parameter: cannot tell path from value');
      const v = markerNumeric(valObj, byId);
      if (!v) return skip('point at a parameter: value not decodable');
      return { elem: 'point', exprTpl: 'Point(' + R(pathId) + ',' + v.exprTpl + ')',
        args: [pathId].concat(v.args), warn: 'point on a path at a parameter (t95)' };
    }
    case 'iteration':          // t76: count in tag 2314 +16
    case 'iterationParam': {   // t89: count is parents[0] (depth iteration)
      // GSP iteration x_{k+1}=f(x_k).  Verified with the user's control sketches:
      //   t76 = [原象, 初象, 初象, …子对象]           count = u32 at tag-2314 offset 16
      //   t89 = [次数参数, 原象, 初象, 初象, …子对象]  count = parents[0] (deep iteration)
      // f is the construction mapping 原象 to 初象, so emit GeoGebra
      // IterationList(f, iv, {start}, count) with the preimage replaced by the variable iv.
      const base = o.kind === 'iterationParam' ? 1 : 0;
      return iterationListPlan(o, byId, o.parents[base]);
    }
    case 'iterateImage': {
      // t77 = the iterates of its first parent X under the iteration given by its second
      // parent.
      if (P.length !== 2) return skip('iterate image needs [object, iteration]');
      const it = byId.get(o.parents[1]), x = byId.get(o.parents[0]);
      // A segment X = Segment(P,Q): GeoGebra's IterationList degrades a segment start, so
      // rebuild the segment iterates from the two point-iteration lists of P and Q:
      //   Sequence(Segment(Element(L_P,k), Element(L_Q,k)), k, 1, count)
      if (it && (it.kind === 'iteration' || it.kind === 'iterationParam') && x &&
          SEG_KINDS.has(x.kind) && x.parents.length === 2) {
        const c = iterationCore(it, byId);
        if (c.skip) return c;
        const Pid = x.parents[0], Qid = x.parents[1];
        if (!listOkStart(byId.get(Pid)) || !listOkStart(byId.get(Qid)))
          return skip('segment iterate image: endpoints are not points/numbers');
        const R2 = id => '{#' + id + '}';
        const LP = 'IterationList(' + c.fTpl + ',iv,{' + R2(Pid) + '},' + c.cntTpl + ')';
        const LQ = 'IterationList(' + c.fTpl + ',iv,{' + R2(Qid) + '},' + c.cntTpl + ')';
        return { elem: 'list',
          exprTpl: 'Sequence(Segment(Element(' + LP + ',k),Element(' + LQ + ',k)),k,1,' + c.cntTpl + ')',
          args: [Pid, Qid].concat(c.args || []).concat(c.extra),
          warn: 'segment iterate image -> Sequence of two point-iteration lists' };
      }
      return iterationListPlan(it, byId, o.parents[0]);
    }
    case 'customXformPt':      // t101 = custom-transformation image of a point
    case 'customXform':        // t102 = same, for a non-point result
      return customXformPlan(o, byId);
    case 'curveIntersect': {
      // t98 = the intersection of a function graph with another path.  A t72 parent is the
      // plot object (skipped, recreated by its function), so resolve it to the function.
      if (P.length < 2) return skip('curve intersection needs two paths');
      const resolve = id => {
        const q = byId.get(id);
        return (q && q.srcType === 72 && q.parents && q.parents.length) ? q.parents[0] : id;
      };
      const a = resolve(o.parents[0]), b = resolve(o.parents[1]);
      // GeoGebra's Intersect accepts functions/lines/conics, but not a GeoLocus.
      if (elemTypeOf(byId.get(a), byId) === 'locus' || elemTypeOf(byId.get(b), byId) === 'locus')
        return skip('curve intersection: a Locus argument is rejected by Intersect');
      const k = (byId.sibIndex && byId.sibIndex.get(o.id)) || 1;
      return { elem: 'point', exprTpl: 'Intersect(' + R(a) + ',' + R(b) + ',' + k + ')',
        args: [a, b], warn: 'intersection of a function graph with a path (t98)' };
    }
    case 'ratioMeasure': {
      const r = ratioTemplate(o, byId);
      if (r) return { elem: 'numeric', exprTpl: r.tpl, args: r.ids };
      return skip('ratio measure: unsupported parents');
    }
    case 'abscissa': {
      // SimpleMeasure mT13 = (x(P) - originX)/unitX in the coordinate system of parent 1.
      const pid = pointLikeId(o.parents[0], byId);
      if (pid != null && P.length === 2) {
        const cs = coordSysRef(P[1], byId, R);
        if (cs) return { elem: 'numeric',
          exprTpl: '(x(' + R(pid) + ') - (' + cs.ox + '))/(' + cs.ux + ')', args: o.parents };
      }
      return skip('abscissa needs point + coordinate system');
    }
    case 'ordinate': {
      // SimpleMeasure mT14 = -(y(P) - originY)/unitY.
      const pid = pointLikeId(o.parents[0], byId);
      if (pid != null && P.length === 2) {
        const cs = coordSysRef(P[1], byId, R);
        if (cs) return { elem: 'numeric',
          exprTpl: '(y(' + R(pid) + ') - (' + cs.oy + '))/(' + cs.uy + ')', args: o.parents };
      }
      return skip('ordinate needs point + coordinate system');
    }
    case 'plotXY': {
      // PlotXY: a point at (xExpr, yExpr) in a coordinate system (dynamic plot).
      if (P.length >= 3) {
        const cs = coordSysRef(P[2], byId, R);
        if (cs) return { elem: 'point',
          exprTpl: '(' + cs.ox + ' + (' + R(o.parents[0]) + ')*(' + cs.ux + '), ' + cs.oy + ' + (' + R(o.parents[1]) + ')*(' + cs.uy + '))',
          args: [o.parents[0], o.parents[1], o.parents[2]],
          warn: 'dynamic plot point (PlotXY) in a coordinate system' };
      }
      return skip('plotXY needs x,y,coordinate system');
    }
    case 'formula': {
      // t73 = a rendered formula/text object (rich tag-2300 markup).  Decode its displayed
      // text and emit it as a GeoGebra text object.
      const rec = ((o._raw && o._raw.recs) || []).find(x => x.tag === 2300);
      let txt = '';
      if (rec) { try { txt = require('./gsp.js').decodeGspText(rec.pay); } catch (e) { txt = ''; } }
      if (!txt) txt = o.label || '';
      if (!txt) return skip('formula text (t73) is empty');
      return { elem: 'text',
        exprTpl: '"' + String(txt).replace(/\\/g, '\\\\').replace(/"/g, "'").replace(/[\r\n]+/g, ' ') + '"',
        warn: 'formula text (t73)' };
    }
    case 'text': {
      if (o.msg) {                       // FixedText: message stored inline (tag 2300)
        const s = String(o.msg).replace(/\\/g, '\\\\').replace(/"/g, "'")
          .replace(/[\r\n]+/g, ' ');
        return { elem: 'text', exprTpl: '"' + s + '"' };
      }
      {
        const dec = decodedExpr(o);      // t48 "Calculate" object: a stored numeric/functional expression
        if (dec) {
          if (!decodedRefsUsable(dec, byId))
            return skip('formula references a segment/circle by value (measure semantics not modelled)');
          if (usesX(dec.exprTpl)) return { elem: 'function', exprTpl: dec.exprTpl, args: dec.args };
          return { elem: 'numeric', exprTpl: dec.exprTpl, args: dec.args };
        }
      }
      const l = o.label || '';
      if (/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef ]{1,}/.test(l) || l.length > 14)
        return { elem: 'text', exprTpl: '"' + l.replace(/"/g, "'") + '"' };
      return skip('text/metric content (tag 2311) not decodable');
    }
    case 'polygonOrButton':
      return skip('polygon/button hybrid (not geometry)');
    case 'button': {
      const b = o.button;
      if (!b) return skip('action button without metadata');
      if (!o.parents.length) return skip('action button without targets');
      const bx = Math.max(0, Math.min(GEO_W - 140, b.left));
      const by = Math.max(0, Math.min(GEO_H - 40, b.top));
      // kind 0/1 = hide/show the parent objects; kind 2 = animate the parent point(s)
      // along their path.  Other kinds (move/scroll/simultaneous) have no faithful
      // GeoGebra equivalent and are skipped rather than guessed at.
      if (b.code === 0 || b.code === 1)
        return { elem: 'button', args: o.parents,
          btn: { x: bx, y: by, targets: o.parents.slice(), verb: b.code === 0 ? 'hide' : 'show' } };
      if (b.code === 2) {
        // The animate targets are narrowed after planning (step 2), when we know
        // which objects became animatable (a free-on-path point or an independent
        // slider).  A GSP animate button can also drive a plain parameter, which
        // our converter emits as a GeoGebra numeric.
        return { elem: 'button', args: o.parents.slice(),
          btn: { x: bx, y: by, targets: o.parents.slice(), verb: 'animate' } };
      }
      // kind 7 = simultaneous: its parents are other action buttons; clicking it
      // clicks each of them (SimultaneousButton.handleClick).  Emit a button whose
      // click script inlines the (surviving) triggered buttons' scripts.
      if (b.code === 7)
        return { elem: 'button', args: o.parents.slice(),
          btn: { x: bx, y: by, targets: o.parents.slice(), verb: 'simul' } };
      // kind 3 = move.  moveAction stores the parents as [., .] pairs and drags one
      // point of each pair (the *source*) toward the other (the *destination*); the
      // source must be a draggable point, so each pair is ordered by which side is
      // draggable.  GeoGebra performs the same end state instantly with SetCoords.
      if (b.code === 3) {
        if (o.parents.length % 2 !== 0) return skip('move button needs an even target count');
        const pairs = [];
        for (let i = 0; i + 1 < o.parents.length; i += 2) {
          const a = byId.get(o.parents[i]), c = byId.get(o.parents[i + 1]);
          const da = isDraggable(a), dc = isDraggable(c);
          // The binary stores the parents as [source, dest] (reverse of moveAction's
          // (dest, source) constructor): in 5,137 pairs the draggable point is the
          // even one and in only 169 it is the odd one.  So the draggable side is the
          // source; when both are draggable the even (source) moves toward the odd.
          if (da && dc && isPointish(c)) pairs.push([o.parents[i + 1], o.parents[i]]);
          else if (da && !dc && isPointish(c)) pairs.push([o.parents[i + 1], o.parents[i]]);
          else if (dc && !da && isPointish(a)) pairs.push([o.parents[i], o.parents[i + 1]]);
          else return skip('move button pair ambiguous (source/destination)');
        }
        return { elem: 'button', args: o.parents.slice(),
          btn: { x: bx, y: by, pairs, targets: o.parents.slice(), verb: 'move' } };
      }
      return skip('action button kind ' + b.code + ' (not converted)');
    }
    default: {
      // GSP function (t71) and derivative (t78) objects store their definition
      // in a tag-2311 program; t72 is the plot, which GeoGebra draws from the
      // function itself.
      if (o.srcType === 72) {
        // The plot object: GeoGebra draws it from the function itself, so emit the graph as
        // a function referencing the same definition (kept so the object count survives).
        const fn = o.parents && byId.get(o.parents[0]);
        const fp = fn ? planOf(fn, byId) : null;
        if (fp && !fp.skip && fp.elem === 'function' && fp.exprTpl)
          return { elem: 'function', exprTpl: fp.exprTpl, args: fp.args || [],
            warn: 'function plot (graph of its function)' };
        return skip('function plot without an emittable function');
      }
      if (o.srcType === 71 || o.srcType === 78) {
        const dec = decodedExpr(o);
        if (dec && decodedRefsUsable(dec, byId)) return { elem: 'function', exprTpl: dec.exprTpl, args: dec.args };
        return skip('function definition (tag 2311) not decodable / geometry-valued refs');
      }
      if (o.srcType === 32) {
        // t32 = a "tool folder" macro instance (the tool definition lives in an external file).
        // GSP records the tool's *result* object as the first parent, so emit the instance as an
        // alias of that parent (same element kind, expression = the parent's label).
        const p0 = o.parents && o.parents[0];
        const pp = p0 != null ? planOf(byId.get(p0), byId) : null;
        if (pp && !pp.skip && pp.elem)
          return { elem: pp.elem, exprTpl: R(p0), args: [p0],
            warn: 'tool-folder macro instance (aliased to its result object)' };
        return skip('macro instance: result object not emittable');
      }
      // unknown type
      if (o.coords) {
        const g = toPt(o.coords);
        return { elem: 'point', free: { xy: g }, warn: 'unknown GSP type ' + o.srcType + ' shown as free point' };
      }
      return skip('unknown GSP type ' + o.srcType + ' (no coords)');
    }
  }
}

// ---------- header template (structure copied from known-good GeoGebra 4.2 file) ----------
// NOTE: element names/enums here are exactly those GeoGebra accepts; using e.g.
// <angleUnit val="0"/> or <coordMode>/<missingsVal> makes GeoGebra 5.4 refuse the file.
function header(title, xZero, yZero, scale, yscale) {
  if (yscale == null) yscale = scale;
  const id = 'gspconv-' + Date.now().toString(16) + '-' + Math.floor(Math.random() * 1e9).toString(16);
  const W = GEO_W, H = GEO_H;
  return '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<geogebra format="4.2" id="' + id + '"  ' +
    'xsi:noNamespaceSchemaLocation="http://www.geogebra.org/ggb.xsd" xmlns="" ' +
    'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" >\n' +
    '<gui>\n' +
    '\t<window width="' + W + '" height="' + H + '" />\n' +
    '\t<perspectives>\n<perspective id="tmp">\n' +
    '\t<panes>\n\t<pane location="" divider="0.25" orientation="1"/>\n</panes>\n' +
    '\t<views>\n' +
    '\t\t<view id="4097" visible="false" inframe="false" stylebar="true" location="1,1,1,1" size="400" window="100,100,700,550"/>\n' +
    '\t\t<view id="512" toolbar="0" visible="false" inframe="false" stylebar="false" location="1,1,1" size="500" window="100,100,600,400"/>\n' +
    '\t\t<view id="4" toolbar="0 || 2020 , 2021 , 2022 , 66 || 2001 , 2003 , 2002 , 2004 , 2005 || 2040 , 2041 , 2042 , 2044 , 2043" visible="false" inframe="false" stylebar="false" location="1,1" size="300" window="100,100,600,400" />\n' +
    '\t\t<view id="8" toolbar="1001 | 1002 | 1003  || 1005 | 1004 || 1006 | 1007 || 1008 1009" visible="false" inframe="false" stylebar="false" location="1,3" size="300" window="100,100,600,400" />\n' +
    '\t\t<view id="1" visible="true" inframe="false" stylebar="false" location="1" size="' + Math.round(W * 0.7) + '" window="100,100,600,400" />\n' +
    '\t\t<view id="2" visible="true" inframe="false" stylebar="false" location="3" size="' + Math.round(W * 0.3) + '" tab="ALGEBRA" window="100,100,600,400" />\n' +
    '\t\t<view id="16" visible="false" inframe="false" stylebar="false" location="1" size="150" window="50,50,500,500" />\n' +
    '\t\t<view id="32" visible="false" inframe="false" stylebar="true" location="1" size="150" window="50,50,500,500" />\n' +
    '\t\t<view id="64" visible="false" inframe="false" stylebar="false" location="1" size="150" window="50,50,500,500" />\n' +
    '\t\t<view id="70" visible="false" inframe="false" stylebar="true" location="1" size="150" window="50,50,500,500" />\n' +
    '\t</views>\n' +
    '\t<toolbar show="true" items="0 39 59 || 1 501 5 19 67 72 | 2 15 45 18 , 7 37 | 4 3 8 9 , 13 44 , 58 , 47 || 16 51 64 70 65 | 10 34 53 11 , 24  20 22 , 21 23 | 55 56 57 , 12 || 36 46 , 38 49 50 , 71 | 30 29 54 32 31 33 | 17 26 62 , 14 66 68 | 25 52 60 61 || 40 41 42 , 27 28 35 , 6" position="1" help="false"/>\n' +
    '\t<input show="true" cmd="true" top="algebra" />\n' +
    '\t<dockBar show="true" east="true"/>\n' +
    '</perspective>\n\t</perspectives>\n' +
    '\t<labelingStyle  val="3"/>\n\t<font  size="12"/>\n' +
    '\t<graphicsSettings javaLatexFonts="false"/>\n' +
    '\t<consProtColumns  col0="true" col1="true" col2="false" col3="true" col4="false" col5="true" col6="true" col7="false"/>\n' +
    '\t<consProtocol useColors="true" addIcons="false" showOnlyBreakpoints="false"/>\n' +
    '</gui>\n' +
    '<euclidianView>\n' +
    '\t<size  width="' + VIEW_W + '" height="' + VIEW_H + '"/>\n' +
    '\t<coordSystem xZero="' + fmt(xZero) + '" yZero="' + fmt(yZero) + '" scale="' + fmt(scale) + '" yscale="' + fmt(yscale) + '"/>\n' +
    '\t<evSettings axes="true" grid="false" gridIsBold="false" pointCapturing="3" rightAngleStyle="2" checkboxSize="13" gridType="0"/>\n' +
    '\t<bgColor r="255" g="255" b="255"/>\n' +
    '\t<axesColor r="0" g="0" b="0"/>\n' +
    '\t<gridColor r="192" g="192" b="192"/>\n' +
    '\t<lineStyle axes="1" grid="10"/>\n' +
    '\t<axis id="0" show="true" label="" unitLabel="" tickStyle="1" showNumbers="true"/>\n' +
    '\t<axis id="1" show="true" label="" unitLabel="" tickStyle="1" showNumbers="true"/>\n' +
    '</euclidianView>\n' +
    '<kernel>\n' +
    '\t<continuous val="false"/>\n\t<decimals val="2"/>\n\t<angleUnit val="degree"/>\n' +
    '\t<algebraStyle val="0"/>\n\t<coordStyle val="0"/>\n\t<angleFromInvTrig val="false"/>\n' +
    '</kernel>\n' +
    '<scripting blocked="false" disabled="false"/>\n' +
    '<construction title="' + xmlEsc(title || '') + '" author="" date="">\n';
}

function styleOf(o) {
  const s = (o.style || {});
  let r = 0, g = 0, b = 0;
  if (typeof s.color === 'number') { r = s.color & 0xff; g = (s.color >> 8) & 0xff; b = (s.color >> 16) & 0xff; }
  return r + ',' + g + ',' + b;
}

// ---------- main writer ----------
function irToGgb(ir) {
  const byId = new Map();
  for (const o of ir.objects) { o._unit = ir.meta && ir.meta.unit ? ir.meta.unit : 'gsp'; o._byId = byId; byId.set(o.id, o); }

  // 0) sketch coordinate frame (custom axes) + which functions are plotted (t72).
  // A sketch with a single, unambiguous coordinate system is emitted *in that system*: the
  // system's origin becomes (0,0) and its unit becomes 1, so a plot point (x,y) lands at
  // GeoGebra (x,y) — matching what the sketch's own axes/grid show.  (Multiple coordinate
  // systems stay in plain pixel mapping.)
  byId.frame = sketchFrame(ir, byId);
  byId.plotted = new Map();
  for (const o of ir.objects) {
    if (o.srcType === 72 && o.parents && o.parents.length) {
      const d = plotDomain(o);
      byId.plotted.set(o.parents[0], { xmin: d ? d[0] : null, xmax: d ? d[1] : null });
    }
  }
  // Coordinate-axis origins (Axis4 first parent) are structural: in the sketch they anchor
  // the whole coordinate system, so they are emitted as fixed points (not draggable).
  byId.fixedPoints = new Set();
  for (const o of ir.objects)
    if ((o.srcType === 58 || o.srcType === 59) && o.parents && o.parents.length)
      byId.fixedPoints.add(o.parents[0]);
  // t98 intersections: among instances that share the same parent pair, the N-th one (by id)
  // is the N-th intersection point (GeoGebra's Intersect(..., k) index).
  byId.sibIndex = new Map();
  {
    const groups = new Map();
    for (const o of ir.objects) {
      if (o.srcType !== 98 || !o.parents || o.parents.length < 2) continue;
      const key = [o.parents[0], o.parents[1]].sort((x, y) => x - y).join('_');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(o.id);
    }
    for (const ids of groups.values()) {
      ids.sort((a, b) => a - b);
      ids.forEach((id, i) => byId.sibIndex.set(id, i + 1));
    }
  }

  // 1) plan every object
  const plans = new Map();
  for (const o of ir.objects) {
    let p;
    try { p = planOf(o, byId); } catch (e) { p = { skip: 'planner error: ' + e.message }; }
    plans.set(o.id, p);
  }
  // 2) cascade: drop objects whose {#id} refs are not emitable
  let changed = true;
  const emit = id => { const p = plans.get(id); return p && !p.skip; };
  while (changed) {
    changed = false;
    for (const o of ir.objects) {
      const p = plans.get(o.id);
      if (!p || p.skip) continue;
      const refs = [];
      if (p.exprTpl) for (const m of p.exprTpl.matchAll(/\{#(\d+)\}/g)) refs.push(parseInt(m[1], 10));
      const bad = refs.find(id => !byId.has(id) || !emit(id));
      if (bad !== undefined) {
        plans.set(o.id, { skip: 'depends on skipped object #' + bad });
        changed = true;
      }
      // Buttons reach their targets through a click script, not an expression:
      // keep the button as long as one target survives and drop the rest.
      const p2 = plans.get(o.id);
      if (p2 && !p2.skip && p2.elem === 'button' && p2.btn) {
        if (p2.btn.verb === 'move') {
          p2.btn.pairs = p2.btn.pairs.filter(([d, s]) => byId.has(d) && byId.has(s) && emit(d) && emit(s) &&
            isPointish(byId.get(d)) && planSettable(plans.get(s)));
          if (!p2.btn.pairs.length) { plans.set(o.id, { skip: 'all move targets skipped' }); changed = true; }
        } else {
          let keep = p2.btn.targets.filter(id => byId.has(id) && emit(id));
          if (p2.btn.verb === 'animate') keep = keep.filter(id => planIsAnimatable(plans.get(id)));
          if (p2.btn.verb === 'simul')
            keep = keep.filter(id => { const q = plans.get(id); return q && !q.skip && q.elem === 'button' && q.btn; });
          if (!keep.length) {
            plans.set(o.id, { skip: p2.btn.verb === 'animate'
              ? 'animate button without animatable target' : 'all button targets skipped' });
            changed = true;
          } else if (keep.length !== p2.btn.targets.length) p2.btn.targets = keep;
        }
      }
    }
  }
  // 3) assign labels to survivors
  const used = new Set();
  const labels = new Map();
  // Reserve every explicit label first, so an earlier object's generated label can
  // never steal a later object's explicit name (e.g. unnamed segments defaulting
  // to "O" before the explicit point "O" is seen).
  const reservedFor = new Map();
  for (const o of ir.objects) {
    if (!emit(o.id)) continue;
    const base = String(o.label || '').trim();
    if (/^[A-Za-z][A-Za-z0-9_']{0,14}$/.test(base) &&
        !RESERVED.has(base) && !RESERVED.has(base.toLowerCase()) && !used.has(base)) {
      used.add(base);
      reservedFor.set(o.id, base);
    }
  }
  for (const o of ir.objects) {
    if (!emit(o.id)) continue;
    if (reservedFor.has(o.id)) { labels.set(o.id, reservedFor.get(o.id)); continue; }
    const pl = plans.get(o.id) || {};
    // name generated objects after what they became: f for functions, n for numbers,
    // text for textual annotations (GSP type 48 can be either a calculation or text).
    let stem;
    if (o.kind === 'text') stem = pl.elem === 'function' ? 'f' : pl.elem === 'numeric' ? 'n' : 'text';
    else if (pl.elem === 'function') stem = 'f';
    else if (pl.elem === 'button') stem = 'btn';
    labels.set(o.id, sanitizeLabel(o.label, used, stem));
  }
  // 4) build elements
  const warnings = (ir.warnings || []).slice();
  const emitted = [];
  const coordsAll = [];
  const usedImages = new Set();
  // Recursively build a button's click script.  A simultaneous button inlines the
  // scripts of the buttons it triggers (GSP SimultaneousButton.handleClick).
  const buildBtnScript = (p, depth) => {
    if (!p || !p.btn || depth > 8) return '';
    if (p.btn.verb === 'simul')
      return p.btn.targets.map(id => buildBtnScript(plans.get(id), depth + 1)).filter(Boolean).join('\n');
    if (p.btn.verb === 'move')
      return p.btn.pairs.map(([d, s]) => {
        const dt = labels.get(d) || 'undefined_1', st = labels.get(s) || 'undefined_1';
        return 'SetCoords(' + st + ', x(' + dt + '), y(' + dt + '))';
      }).join('\n');
    return p.btn.targets.map(id => {
      const t = labels.get(id) || 'undefined_1';
      return p.btn.verb === 'show' ? 'SetVisibleInView(' + t + ',1,true)'
           : p.btn.verb === 'hide' ? 'SetVisibleInView(' + t + ',1,false)'
           : 'StartAnimation(' + t + ',true)';
    }).join('\n');
  };
  for (const o of ir.objects) {
    const p = plans.get(o.id);
    if (!p || p.skip) { if (o.kind !== 'free' || !o.coords) warnings.push('skip #' + o.id + ' t' + o.srcType + ' ' + o.kind + ': ' + tr(p.skip)); continue; }
    if (p.warn) warnings.push('#' + o.id + ' t' + o.srcType + ': ' + tr(p.warn));
    if (p.free && p.free.assumed)
      warnings.push('#' + o.id + ' t' + o.srcType + ': ' + tr('value not stored in GSP; assumed') + ' ' + p.free.value);
    const lab = labels.get(o.id);
    const rgb = styleOf(o);
    const dep = !p.free;
    // Action buttons are GeoGebra <button> objects driven by a click script
    // (<ggbscript>), positioned with <absoluteScreenLocation>.  The script is
    // built from the (surviving) targets, so a button never references a
    // dropped object.
    if (p.elem === 'button' && !p.btn) {
      warnings.push('#' + o.id + ' t' + o.srcType + ': ' + tr('button plan without metadata'));
      continue;
    }
    if (p.elem === 'button') {
      const script = buildBtnScript(p, 0);
      const gspLabel = String(o.label || '').trim();
      const useCaption = !!gspLabel && gspLabel !== lab;
      let bi = '';
      bi += '\t<show object="true" label="true"/>\n';
      bi += '\t<objColor r="0" g="0" b="0" alpha="0"/>\n';
      bi += '\t<bgColor r="255" g="255" b="255" alpha="255"/>\n';
      bi += '\t<layer val="0"/>\n';
      if (useCaption) bi += '\t<caption val="' + xmlEsc(gspLabel) + '"/>\n';
      bi += '\t<labelMode val="' + (useCaption ? '3' : '0') + '"/>\n';
      bi += '\t<animation step="0.1" type="0" playing="false"/>\n';
      bi += '\t<auxiliary val="true"/>\n';
      bi += '\t<absoluteScreenLocation x="' + Math.round(p.btn.x) + '" y="' + Math.round(p.btn.y) + '"/>\n';
      bi += '\t<ggbscript val="' + xmlEsc(script).replace(/\n/g, '&#10;') + '"/>\n';
      emitted.push('<element type="button" label="' + xmlEsc(lab) + '">\n' + bi + '</element>');
      continue;
    }
    if (p.elem === 'image') {
      // GSP picture -> GeoGebra <image>.  A *base* picture carries the file + corners; a
      // *transformed* picture (translation/rotation/dilation/reflection of a picture) instead
      // carries an expression and inherits the bitmap, so it has no <file>.
      let exprLine = '', ii = '';
      if (p.exprTpl) {
        const exp = p.exprTpl.replace(/\{#(\d+)\}/g, (m, id) => labels.get(parseInt(id, 10)) || 'undefined_1');
        exprLine = '<expression label="' + xmlEsc(lab) + '" exp="' + xmlEsc(exp) + '" />\n';
      } else {
        ii += '\t<file name="images/image' + ((p.imageIndex | 0) + 1) + '.png"/>\n';
        ii += '\t<inBackground val="false"/>\n';
        if (p.freeCorners) {
          p.freeCorners.forEach((c, k) => {
            ii += '\t<startPoint number="' + k + '" x="' + fmt(c.x) + '" y="' + fmt(c.y) + '" z="1"/>\n';
          });
        } else if (p.corners) {
          p.corners.forEach((cid, k) => {
            ii += '\t<startPoint number="' + k + '" exp="' + xmlEsc(labels.get(cid) || 'undefined_1') + '"/>\n';
          });
        } else {
          // Anchored picture: corner 0 = the anchor (bottom-left); width to the right, height up.
          const anchor = labels.get(p.anchorId) || 'undefined_1';
          ii += '\t<startPoint number="0" exp="' + xmlEsc(anchor) + '"/>\n';
          ii += '\t<startPoint number="1" exp="' + xmlEsc('(' + anchor + ')+(' + fmt(p.dw) + ',0)') + '"/>\n';
          ii += '\t<startPoint number="2" exp="' + xmlEsc('(' + anchor + ')+(0,' + fmt(p.dh) + ')') + '"/>\n';
        }
        usedImages.add(p.imageIndex | 0);
      }
      ii += '\t<show object="true" label="false"/>\n';
      ii += '\t<objColor r="0" g="0" b="0" alpha="1"/>\n';
      ii += '\t<layer val="0"/>\n';
      ii += '\t<labelMode val="0"/>\n';
      emitted.push(exprLine + '<element type="image" label="' + xmlEsc(lab) + '">\n' + ii + '</element>');
      continue;
    }
    let exprLine = '';
    if (p.exprTpl) {
      let exp = p.exprTpl.replace(/\{#(\d+)\}/g, (m, id) => labels.get(parseInt(id, 10)) || 'undefined_1');
      // A function whose expression has no free variable is loaded by GeoGebra as a number
      // (rendered as a slider).  GSP stores constant functions (e.g. f(x) = sqrt(3)); write
      // them as "<label>(x)=..." so GeoGebra keeps the function and draws its graph.
      if (p.elem === 'function' && !usesX(exp)) exp = lab + '(x)=' + exp;
      exprLine = '<expression label="' + xmlEsc(lab) + '" exp="' + xmlEsc(exp) + '" />\n';
      if (process.env.GSP_DUMP_EXPR)
        console.error('#' + o.id + ' t' + o.srcType + ' ' + o.kind + ' lab=' + lab +
          ' args=' + JSON.stringify(p.args || []) + ' exp=' + exp);
    }
    let inner = '';
    // Viewport extent: a conic reaches one radius beyond its two defining points, so fitting
    // only the emitted points clips circles in real sketches (a dashed circle was cut in half).
    // Add the four extreme points whenever the radius follows from the parents.
    if (!p.skip && p.elem === 'conic' && o.parents && o.parents.length >= 2) {
      const c0 = byId.get(o.parents[0]), c1 = byId.get(o.parents[1]);
      if (c0 && c0.coords) {
        let r = null;
        if (c1 && c1.coords)
          r = Math.hypot(c1.coords.x - c0.coords.x, c1.coords.y - c0.coords.y) / SCALE;
        else if (c1 && c1.kind === 'segment' && c1.parents && c1.parents.length === 2) {
          const s0 = byId.get(c1.parents[0]), s1 = byId.get(c1.parents[1]);
          if (s0 && s1 && s0.coords && s1.coords)
            r = Math.hypot(s0.coords.x - s1.coords.x, s0.coords.y - s1.coords.y) / SCALE;
        }
        if (r != null && isFinite(r) && r > 0) {
          const cx = c0.coords.x / SCALE, cy = -c0.coords.y / SCALE;
          coordsAll.push({ x: cx - r, y: cy }, { x: cx + r, y: cy }, { x: cx, y: cy - r }, { x: cx, y: cy + r });
        }
      }
    }
    // A dependent number is a GSP measurement read-out (slope / length / angle / ratio ...).
    // GeoGebra draws *every* shown number as a slider-like figure, which is not what GSP
    // shows, so keep measurements out of the graphics view.  Free numbers (parameters) stay
    // visible as draggable sliders, the idiomatic GeoGebra representation of a GSP parameter.
    const showObj = p.elem !== 'numeric' || !dep;
    inner += '\t<show object="' + (showObj ? 'true' : 'false') + '" label="' + (dep ? 'false' : 'true') + '"/>\n';
    // Polygon fill opacity lives in the object header (u16 at offset 18: 0xFFFF = opaque,
    // 0x7FFF = 50%).  Verified against a rendered sketch: the stored green (0,128,0) is drawn as
    // (128,192,128) over white, i.e. exactly 50%.  GeoGebra's alpha is a 0..1 float, and alpha
    // only affects fills, so other kinds keep their existing value.
    let alpha = '0';
    if (p.elem === 'polygon' && o.style && typeof o.style.alpha16 === 'number')
      alpha = fmt(Math.min(1, Math.max(0, o.style.alpha16 / 65535)));
    inner += '\t<objColor r="' + rgb.split(',')[0] + '" g="' + rgb.split(',')[1] + '" b="' + rgb.split(',')[2] + '" alpha="' + alpha + '"/>\n';
    inner += '\t<layer val="0"/>\n';
    inner += '\t<labelMode val="0"/>\n';
    if (p.elem === 'point') {
      if (p.free && p.free.xy) {
        inner += '\t<coords x="' + fmt(p.free.xy.x) + '" y="' + fmt(p.free.xy.y) + '" z="1"/>\n';
        coordsAll.push(p.free.xy);
      } else if (p.pathXY) {
        // A free-on-path point: <coords> both positions it and sets its path
        // parameter (GeoGebra's setCoords -> path.pointChanged).
        inner += '\t<coords x="' + fmt(p.pathXY.x) + '" y="' + fmt(p.pathXY.y) + '" z="1"/>\n';
        coordsAll.push(p.pathXY);
      }
      inner += '\t<pointSize val="5"/>\n\t<pointStyle val="0"/>\n';
      if (p.fixed) inner += '\t<fixed val="true"/>\n';
    } else if (p.elem === 'numeric') {
      inner += '\t<value val="' + fmt(p.free ? p.free.value : 0) + '"/>\n';
      if (!dep) inner += '\t<symbolic val="true" />\n';
    } else if (p.elem === 'text') {
      inner += '\t<font serif="false" sizeM="1.1428571428571428" size="2" style="0"/>\n';
    } else if (p.elem === 'segment' || p.elem === 'line' || p.elem === 'conic' || p.elem === 'polygon' || p.elem === 'function' || p.elem === 'locus') {
      // Sketchpad draws with its *thin* weight by default (GObject._thinLinePixelWeight = 1.0
      // px; the weights are hairline 0.5 / thin 1 / medium 3 / thick 5).  The writer used to
      // emit thickness="3" for everything, i.e. Sketchpad's *medium* weight, which made every
      // converted drawing look systematically heavier than the original.  GeoGebra's line
      // thickness is a 1..13 pixel scale, so 1 is the closest match to a thin 1 px line.
      inner += '\t<lineStyle thickness="1" type="0" typeHidden="1" opacity="255"/>\n';
      if (p.elem === 'polygon') inner += '\t<fillType type="0" opacity="128"/>\n';
    }
    const typeAttr = p.elem;
    emitted.push(exprLine + '<element type="' + typeAttr + '" label="' + xmlEsc(lab) + '">\n' + inner + '</element>');
  }
  // 5) view: fit bbox of emitted free points.  In a non-uniform sketch frame the sketch's
  // y unit differs from its x unit, so yscale tracks scale by that ratio to reproduce the
  // sketch's aspect on screen.  The fit is done against the *graphics view* size (the window
  // minus the algebra pane), which is what `<euclidianView><size>` describes; using the full
  // window width here left the stored view wider than the real one, so GeoGebra rescaled it on
  // load and content ended up clipped.
  let xZero = VIEW_W / 2, yZero = VIEW_H / 2, scale = 50, yscale = 50;
  const aspect = byId.frame && byId.frame.uxLen > 0 ? byId.frame.uyLen / byId.frame.uxLen : 1;
  if (coordsAll.length) {
    let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
    for (const c of coordsAll) {
      minx = Math.min(minx, c.x); maxx = Math.max(maxx, c.x);
      miny = Math.min(miny, c.y); maxy = Math.max(maxy, c.y);
    }
    const dx = Math.max(maxx - minx, 1e-9), dy = Math.max(maxy - miny, 1e-9);
    scale = Math.min(0.8 * VIEW_W / dx, 0.8 * VIEW_H / (dy * aspect));
    scale = Math.min(Math.max(scale, 2), 400);
    yscale = scale * aspect;
    const cx = (minx + maxx) / 2, cy = (miny + maxy) / 2;
    xZero = VIEW_W / 2 - cx * scale;
    yZero = VIEW_H / 2 + cy * yscale;
  }
  const xml = header(ir.title, xZero, yZero, scale, yscale) + emitted.join('\n') + '\n</construction>\n</geogebra>\n';
  const entries = [{ name: 'geogebra.xml', data: Buffer.from(xml, 'utf8') }];
  const srcImgs = (ir.meta && ir.meta.images) || [];
  for (const idx of usedImages) {
    const im = srcImgs[idx];
    if (im) entries.push({ name: 'images/image' + (idx + 1) + '.png', data: Buffer.from(im.data) });
  }
  const buf = zip(entries);
  return { buf, xml, warnings, stats: { planned: emitted.length, total: ir.objects.length }, images: [...usedImages] };
}

// ---------- reader: .ggb -> IR ----------
function parseAttrs(s) {
  const out = {};
  for (const m of s.matchAll(/([A-Za-z_][\w:.-]*)\s*=\s*"([^"]*)"/g)) out[m[1]] = m[2]
    .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return out;
}
const FUNCS = new Set(['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh',
  'sqrt', 'abs', 'exp', 'ln', 'log', 'floor', 'ceil', 'round', 'mod', 'min', 'max',
  'x', 'y', 'z', 'distance', 'length', 'spectrum', 'deg', 'rad', 'isclose']);
function refsOf(src) {
  const out = new Set();
  if (!src) return out;
  for (const m of String(src).matchAll(/[A-Za-z][A-Za-z0-9_']*/g)) {
    const w = m[0];
    if (FUNCS.has(w)) continue;
    out.add(w);
  }
  return out;
}

function ggbToIR(buf) {
  const entries = unzip(buf);
  const xmlE = entries.get('geogebra.xml');
  if (!xmlE) throw new Error('no geogebra.xml in ggb');
  const xml = xmlE.toString('utf8');
  const ci = xml.indexOf('<construction');
  const ce = xml.lastIndexOf('</construction>');
  const body = ci >= 0 ? xml.slice(ci, ce) : xml;
  const warnings = [];

  // expressions
  const exprMap = new Map();
  for (const m of body.matchAll(/<expression\b([^>]*)\/>/g)) {
    const a = parseAttrs(m[1]);
    if (a.label) exprMap.set(a.label, { exp: a.exp || '', type: a.type || '' });
  }
  // commands
  const cmdMap = new Map();
  for (const m of body.matchAll(/<command\b([^>]*)>([\s\S]*?)<\/command>/g)) {
    const name = parseAttrs(m[1]).name || '';
    const inM = /<input\b([^>]*)\/?>/.exec(m[2]);
    const outM = /<output\b([^>]*)\/?>/.exec(m[2]);
    const arr = s => {
      if (!s) return [];
      const a = parseAttrs(s);
      return Object.keys(a).filter(k => /^a\d+$/.test(k)).sort((x, y) => +x.slice(1) - +y.slice(1)).map(k => a[k]);
    };
    for (const o of arr(outM && outM[1])) cmdMap.set(o, { name, args: arr(inM && inM[1]) });
  }
  // elements
  const objects = [];
  for (const m of body.matchAll(/<element\b([^>]*)>([\s\S]*?)<\/element>/g)) {
    const a = parseAttrs(m[1]);
    const inner = m[2];
    let coords = null;
    const cM = /<coords\b([^>]*)\/>/.exec(inner);
    if (cM) {
      const c = parseAttrs(cM[1]);
      if (c.x !== undefined) coords = { x: +c.x, y: +c.y };
      else if (c.coords) { const p = c.coords.split(','); coords = { x: +p[0], y: +p[1] }; }
    }
    let value = null;
    const vM = /<value\b([^>]*)\/>/.exec(inner);
    if (vM) { const v = +parseAttrs(vM[1]).val; if (isFinite(v)) value = v; }
    const shM = /<show\b([^>]*)\/>/.exec(inner);
    const visible = shM ? parseAttrs(shM[1]).object !== 'false' : true;
    const colM = /<objColor\b([^>]*)\/>/.exec(inner);
    let color = null;
    if (colM) {
      const c = parseAttrs(colM[1]);
      color = (+(c.r || 0)) & 0xff | (((+(c.g || 0)) & 0xff) << 8) | (((+(c.b || 0)) & 0xff) << 16);
    }
    const label = a.label || '';
    const ex = exprMap.get(label);
    const cmd = cmdMap.get(label);
    const kindParts = {
      id: objects.length + 1,
      kind: 'ggb',
      ggbType: a.type || '',
      label,
      expr: ex ? ex.exp : null,
      cmd: cmd || null,
      coords,          // ggb units
      value,
      visible,
      color,
      parents: [],
      _raw: null,
      srcType: -1,
      params: [],
      style: color !== null ? { color } : {}
    };
    objects.push(kindParts);
  }
  // infer parents from expression/command refs
  const byLabel = new Map();
  for (const o of objects) if (o.label) byLabel.set(o.label, o);
  for (const o of objects) {
    const src = o.expr || (o.cmd ? o.cmd.name + '(' + o.cmd.args.join(',') + ')' : '');
    for (const ref of refsOf(src)) {
      const t = byLabel.get(ref);
      if (t && t.id !== o.id) o.parents.push(t.id);
    }
    if (!o.expr && !o.cmd && o.ggbType !== 'point') {
      // free non-point without expression is fine (numeric/text), but flag odd cases
      if (['segment', 'line', 'conic'].includes(o.ggbType)) warnings.push('no definition for ' + o.label);
    }
  }
  const titleM = /<construction[^>]*\btitle="([^"]*)"/.exec(xml);
  return {
    source: 'ggb',
    title: titleM ? titleM[1] : '',
    objects,
    warnings,
    meta: { unit: 'ggb' }
  };
}

// Split a multi-page GSP IR into one single-page IR per section, pulling in any
// cross-page parents a page depends on.  Used to emit one .ggb per sketch page.
function sectionIR(ir, ids) {
  const set = new Set(ids || []);
  const byId = new Map(ir.objects.map(o => [o.id, o]));
  const stack = [...set];
  while (stack.length) {
    const o = byId.get(stack.pop());
    if (!o) continue;
    for (const p of (o.parents || [])) if (!set.has(p)) { set.add(p); stack.push(p); }
  }
  return { ...ir, objects: ir.objects.filter(o => set.has(o.id)), meta: { ...ir.meta, hasSections: false } };
}

// Returns [{ name, buf, doc }] — one entry per non-empty page (or a single entry when the
// sketch is single-page).
function irToGgbPages(ir) {
  const secs = (ir.meta && ir.meta.sections) || [];
  if (secs.length > 1) {
    const out = [];
    secs.forEach((s, i) => {
      if (!s.ids || !s.ids.length) return;
      const r = irToGgb(sectionIR(ir, s.ids));
      out.push({ name: s.name || ('page' + (i + 1)), buf: r.buf, doc: r });
    });
    return out;
  }
  const r = irToGgb(ir);
  return [{ name: '', buf: r.buf, doc: r }];
}

module.exports = { irToGgb, irToGgbPages, ggbToIR, SCALE, toGgb, toGsp, FUNCS,
  // internals exposed for diagnostics/probes (tools/*): not part of the public API
  planOf, straightRef, elemTypeOf, isPointish, XFORM_KINDS, LINE_KINDS, SEG_KINDS, sketchFrame, plotDomain,
  coordSysRef, axisScaleRef, unitScaleOf, axisHorizontal, gspPosXY };
