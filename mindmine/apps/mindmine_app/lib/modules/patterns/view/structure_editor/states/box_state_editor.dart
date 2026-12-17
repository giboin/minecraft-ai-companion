import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_box_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/menu_toggle.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/option_field.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class BoxStateEditor extends StatelessWidget {
  const BoxStateEditor({
    required this.box,
    required this.states,
    required this.onChanged,
    super.key,
  });

  final BoxDocument box;
  final IMap<String, IList<String>> states;
  final ValueChanged<BoxDocument> onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final state = boxState(box);
    final missing = states.keys.where((key) => !state.containsKey(key));

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s2,
      children: [
        for (final MapEntry(:key, :value) in state.entries)
          Row(
            spacing: theme.spacing.s1,
            children: [
              Expanded(
                child: switch (states[key]) {
                  final values? => OptionField(
                    label: key,
                    value: value,
                    options: values,
                    onChanged: (option) =>
                        onChanged(withStateValue(box, key, option)),
                  ),
                  _ => InputDecorator(
                    decoration: InputDecoration(labelText: key),
                    child: Text(value, style: theme.textStyles.data()),
                  ),
                },
              ),
              IconButton(
                tooltip: l10n.structureRemoveState(key),
                onPressed: () => onChanged(withoutStateKey(box, key)),
                icon: const Icon(Icons.close),
              ),
            ],
          ),
        if (missing.isNotEmpty)
          Align(
            alignment: .centerLeft,
            child: MenuAnchor(
              menuChildren: [
                for (final key in missing)
                  MenuItemButton(
                    onPressed: () => onChanged(
                      withStateValue(box, key, states[key]?.firstOrNull ?? key),
                    ),
                    child: Text(key, style: theme.textStyles.data()),
                  ),
              ],
              builder: (context, menu, _) => TextButton.icon(
                onPressed: menu.toggle,
                icon: const Icon(Icons.add),
                label: Text(l10n.structureAddState),
              ),
            ),
          ),
      ],
    );
  }
}
