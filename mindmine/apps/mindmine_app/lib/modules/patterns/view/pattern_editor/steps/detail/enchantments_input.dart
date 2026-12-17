import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/usecases/item_enchantments.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/menu_toggle.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class EnchantmentsInput extends ConsumerWidget {
  const EnchantmentsInput({
    required this.label,
    required this.item,
    required this.values,
    required this.agentName,
    required this.onChanged,
    super.key,
  });

  final String label;
  final String item;
  final IList<String> values;
  final String? agentName;
  final ValueChanged<IList<String>> onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final fitting = enchantmentsFor(
      ref.watch(patternNamesProvider(agentName)).value ?? .empty,
      item,
    );
    final missing = fitting.where((name) => !values.contains(name));

    return InputDecorator(
      decoration: InputDecoration(labelText: label),
      child: Wrap(
        spacing: theme.spacing.s2,
        runSpacing: theme.spacing.s2,
        crossAxisAlignment: .center,
        children: [
          for (final name in values)
            InputChip(
              label: Text(name, style: theme.textStyles.data()),
              deleteButtonTooltipMessage: l10n.editorRemove(name),
              onDeleted: () => onChanged(values.remove(name)),
            ),
          MenuAnchor(
            menuChildren: [
              for (final name in missing)
                MenuItemButton(
                  onPressed: () => onChanged(values.add(name)),
                  child: Text(name, style: theme.textStyles.data()),
                ),
            ],
            builder: (context, menu, _) => TextButton.icon(
              onPressed: missing.isEmpty ? null : menu.toggle,
              icon: const Icon(Icons.add),
              label: Text(l10n.stepAddEnchantment),
            ),
          ),
        ],
      ),
    );
  }
}
