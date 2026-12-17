import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/menu_toggle.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/structures/structure_name_dialog.dart';
import 'package:mindmine/shared/view/route_opener.dart';

class StructureActionsButton extends StatelessWidget {
  const StructureActionsButton({
    required this.name,
    required this.isFree,
    required this.onRenamed,
    required this.onDeleted,
    super.key,
  });

  final String name;
  final bool Function(String name) isFree;
  final ValueChanged<String> onRenamed;
  final VoidCallback onDeleted;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;

    return RouteOpener(
      openRoute: (context) async {
        final renamed = await showDialog<String>(
          context: context,
          builder: (_) =>
              StructureNameDialog(isFree: isFree, currentName: name),
        );
        if (renamed != null) onRenamed(renamed);
      },
      builder: (_, openRename) => MenuAnchor(
        menuChildren: [
          MenuItemButton(
            onPressed: openRename,
            leadingIcon: const Icon(Icons.edit_outlined),
            child: Text(l10n.structureRename),
          ),
          MenuItemButton(
            onPressed: onDeleted,
            leadingIcon: const Icon(Icons.delete_outline),
            child: Text(l10n.structureDelete),
          ),
        ],
        builder: (context, menu, _) => IconButton(
          tooltip: l10n.structureActions(name),
          onPressed: menu.toggle,
          icon: const Icon(Icons.more_horiz),
        ),
      ),
    );
  }
}
