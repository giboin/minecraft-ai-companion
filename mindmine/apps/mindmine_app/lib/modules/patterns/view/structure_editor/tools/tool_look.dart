import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';

extension ToolLook on StructureTool {
  IconData get icon => switch (this) {
    .select => Icons.near_me_outlined,
    .paint => Icons.brush_outlined,
    .rectangle => Icons.crop_square,
    .dig => Icons.close,
    .keep => Icons.auto_fix_normal_outlined,
    .pick => Icons.colorize_outlined,
    .mark => Icons.place_outlined,
  };

  LogicalKeyboardKey get key => switch (this) {
    .select => .keyV,
    .paint => .keyB,
    .rectangle => .keyM,
    .dig => .keyD,
    .keep => .keyE,
    .pick => .keyI,
    .mark => .keyK,
  };

  String label(AppLocalizations l10n) => switch (this) {
    .select => l10n.structureToolSelect,
    .paint => l10n.structureToolPaint,
    .rectangle => l10n.structureToolRectangle,
    .dig => l10n.structureToolDig,
    .keep => l10n.structureToolKeep,
    .pick => l10n.structureToolPick,
    .mark => l10n.structureToolMark,
  };

  String hint(AppLocalizations l10n) => switch (this) {
    .select => l10n.structureToolSelectHint,
    .paint => l10n.structureToolPaintHint,
    .rectangle => l10n.structureToolRectangleHint,
    .dig => l10n.structureToolDigHint,
    .keep => l10n.structureToolKeepHint,
    .pick => l10n.structureToolPickHint,
    .mark => l10n.structureToolMarkHint,
  };
}
