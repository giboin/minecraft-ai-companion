import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/parameter_kind.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/menu_toggle.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/parameters/parameter_kind_text.dart';

class AddParameterButton extends StatelessWidget {
  const AddParameterButton({required this.onAdded, super.key});

  final ValueChanged<ParameterKind> onAdded;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;

    return MenuAnchor(
      menuChildren: [
        for (final kind in ParameterKind.values)
          MenuItemButton(
            onPressed: () => onAdded(kind),
            child: Text(kind.label(l10n)),
          ),
      ],
      builder: (context, menu, _) => TextButton.icon(
        onPressed: menu.toggle,
        icon: const Icon(Icons.add),
        label: Text(l10n.editorAddParameter),
      ),
    );
  }
}
