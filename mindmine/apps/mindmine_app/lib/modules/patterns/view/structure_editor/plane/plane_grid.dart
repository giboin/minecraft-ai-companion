import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_grid.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_plane.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/plane/plane_actions.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/plane/plane_cell.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/plane/plane_geometry.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/plane/plane_overlay_painter.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class PlaneGrid extends StatefulWidget {
  const PlaneGrid({
    required this.plane,
    required this.depth,
    required this.layout,
    required this.actions,
    required this.wrongBoxes,
    required this.agentName,
    required this.reach,
    required this.controller,
    super.key,
  });

  final StructurePlane plane;
  final int depth;
  final StructureLayout layout;
  final PlaneActions actions;
  final ISet<int> wrongBoxes;
  final String? agentName;
  final PlaneReach reach;
  final StructureEditorController controller;

  @override
  State<PlaneGrid> createState() => _PlaneGridState();
}

class _PlaneGridState extends State<PlaneGrid> {
  IList<CellPosition> _stroke = const IListConst([]);
  CellPosition? _anchor;
  CellPosition? _corner;
  CellPosition? _hovered;

  PlaneBounds get _bounds => planeBounds(widget.layout, widget.plane);

  CellPosition? _positionAt(Offset point) =>
      switch (planeCellAt(point, _bounds, planeCellSize)) {
        final cell? => positionOn(widget.plane, widget.depth, cell),
        null => null,
      };

  void _start(Offset point) => setState(() {
    final position = _positionAt(point);
    if (position == null) return;
    switch (widget.controller.tool) {
      case .rectangle:
        _anchor = position;
        _corner = position;
      case .paint || .dig || .keep:
        _stroke = [position].lock;
      case .select || .pick || .mark:
        break;
    }
  });

  void _move(Offset point) => setState(() {
    final position = _positionAt(point);
    _hovered = position;
    if (position == null) return;
    if (_anchor != null) _corner = position;
    if (_stroke.isNotEmpty && !_stroke.contains(position)) {
      _stroke = _stroke.add(position);
    }
  });

  void _end() {
    final (anchor, corner, stroke) = (_anchor, _corner, _stroke);
    setState(() {
      _anchor = null;
      _corner = null;
      _stroke = const IListConst([]);
    });
    if (anchor != null && corner != null) {
      widget.actions.rectangle(anchor, corner);
    } else if (stroke.isNotEmpty) {
      widget.actions.stroke(stroke);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final bounds = _bounds;
    final (anchor, corner) = (_anchor, _corner);
    final selection = widget.controller.selection;
    final behind = depthBehind(widget.plane, widget.depth);

    return Column(
      spacing: theme.spacing.s2,
      children: [
        MouseRegion(
          onHover: (event) =>
              setState(() => _hovered = _positionAt(event.localPosition)),
          onExit: (_) => setState(() => _hovered = null),
          child: GestureDetector(
            onTapDown: (_) => Focus.of(context).requestFocus(),
            onTapUp: (details) => switch (_positionAt(details.localPosition)) {
              final position? => widget.actions.tap(position),
              null => null,
            },
            onPanStart: (details) => _start(details.localPosition),
            onPanUpdate: (details) => _move(details.localPosition),
            onPanEnd: (_) => _end(),
            onPanCancel: _end,
            child: CustomPaint(
              foregroundPainter: PlaneOverlayPainter(
                outline: zoneOutline(
                  widget.layout,
                  switch (selection) {
                    ZoneSelected(:final box) =>
                      widget.controller.hoveredZone ?? box,
                    CellSelected() ||
                    MarkSelected() ||
                    NothingSelected() => widget.controller.hoveredZone,
                  },
                  widget.plane,
                  widget.depth,
                  bounds,
                ),
                preview: anchor == null || corner == null
                    ? null
                    : spanArea(
                        spanBetween(anchor, corner),
                        widget.plane,
                        widget.depth,
                        bounds,
                        planeCellSize,
                      ),
                previewColor: theme.colors.primary,
                groundY: widget.plane == .front
                    ? groundLine(widget.layout.base, bounds, planeCellSize)
                    : null,
                groundColor: theme.colors.success,
                reach: widget.reach,
                reachColor: theme.colors.primary,
              ),
              child: Column(
                mainAxisSize: .min,
                children: [
                  for (final row in rowsDown(bounds))
                    Row(
                      mainAxisSize: .min,
                      children: [
                        for (final column in columnsAcross(bounds))
                          PlaneCell(
                            layout: widget.layout,
                            plane: widget.plane,
                            position: positionOn(widget.plane, widget.depth, (
                              column: column,
                              row: row,
                            )),
                            behindAt: positionOn(widget.plane, behind, (
                              column: column,
                              row: row,
                            )),
                            agentName: widget.agentName,
                            selection: selection,
                            wrongBoxes: widget.wrongBoxes,
                            stroke: _stroke,
                            onTapped: widget.actions.tap,
                          ),
                      ],
                    ),
                ],
              ),
            ),
          ),
        ),
        Text(switch (_hovered) {
          final position? => l10n.structureCellWhere(
            position.right,
            position.up,
            position.forward,
          ),
          null => l10n.structureHoverHint,
        }, style: theme.textStyles.caption()),
      ],
    );
  }
}
