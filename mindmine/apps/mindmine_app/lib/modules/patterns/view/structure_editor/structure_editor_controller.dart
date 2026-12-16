import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/foundation.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';

enum StructureTool { select, paint, rectangle, dig, keep, pick, mark }

enum StructureView { top, front, solid }

sealed class StructureSelection {
  const StructureSelection();
}

class NothingSelected extends StructureSelection {
  const NothingSelected();
}

class CellSelected extends StructureSelection {
  const CellSelected(this.position);

  final CellPosition position;
}

class ZoneSelected extends StructureSelection {
  const ZoneSelected(this.box);

  final int box;
}

class MarkSelected extends StructureSelection {
  const MarkSelected(this.name);

  final String name;
}

const _recentCount = 8;
const _historyCount = 100;

const _noBlock = '';

class StructureEditorController extends ChangeNotifier {
  StructureEditorController({required this.onEdited});

  final ValueChanged<StructureDocument> onEdited;

  StructureTool _tool = .select;
  String _brush = _noBlock;
  IList<String> _recentBlocks = const IListConst([]);
  StructureView _view = .top;
  int? _level;
  int? _slice;
  StructureSelection _selection = const NothingSelected();
  int? _hoveredZone;
  String? _hoveredParameter;
  IList<StructureDocument> _undone = const IListConst([]);
  IList<StructureDocument> _redone = const IListConst([]);

  StructureTool get tool => _tool;
  String get brush => _brush;
  IList<String> get recentBlocks => _recentBlocks;
  StructureView get view => _view;
  int? get level => _level;
  int? get slice => _slice;
  StructureSelection get selection => _selection;
  int? get hoveredZone => _hoveredZone;
  String? get hoveredParameter => _hoveredParameter;
  bool get canUndo => _undone.isNotEmpty;
  bool get canRedo => _redone.isNotEmpty;

  void pickTool(StructureTool tool) => _set(() => _tool = tool);

  void pickBrush(String block) => _set(() {
    _brush = block;
    _recentBlocks = [
      block,
      ..._recentBlocks.where((recent) => recent != block),
    ].take(_recentCount).toIList();
    _tool = switch (_tool) {
      .select || .dig || .keep || .pick || .mark => .paint,
      .paint || .rectangle => _tool,
    };
  });

  void show(StructureView view) => _set(() => _view = view);

  void pickLevel(int level) => _set(() => _level = level);

  void pickSlice(int slice) => _set(() => _slice = slice);

  void select(StructureSelection selection) =>
      _set(() => _selection = selection);

  void hoverZone(int? box) {
    if (box == _hoveredZone) return;
    _set(() => _hoveredZone = box);
  }

  void hoverParameter(String name) {
    if (name == _hoveredParameter) return;
    _set(() => _hoveredParameter = name);
  }

  void leaveParameter(String name) {
    if (name != _hoveredParameter) return;
    _set(() => _hoveredParameter = null);
  }

  void edit(StructureDocument before, StructureDocument after) {
    if (before == after) return;
    _undone = _undone
        .add(before)
        .reversed
        .take(_historyCount)
        .toList()
        .reversed
        .toIList();
    _redone = const IListConst([]);
    onEdited(after);
    notifyListeners();
  }

  void undo(StructureDocument current) => switch (_undone.lastOrNull) {
    null => null,
    final before => _set(() {
      _undone = _undone.removeLast();
      _redone = _redone.add(current);
      onEdited(before);
    }),
  };

  void redo(StructureDocument current) => switch (_redone.lastOrNull) {
    null => null,
    final after => _set(() {
      _redone = _redone.removeLast();
      _undone = _undone.add(current);
      onEdited(after);
    }),
  };

  void _set(VoidCallback change) {
    change();
    notifyListeners();
  }
}
