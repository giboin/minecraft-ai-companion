import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class PatternScopeField extends StatelessWidget {
  const PatternScopeField({
    required this.agentName,
    required this.agentNames,
    required this.onChanged,
    super.key,
  });

  final String? agentName;
  final IList<String> agentNames;
  final ValueChanged<String?> onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return DropdownButtonFormField<String?>(
      initialValue: agentName,
      decoration: InputDecoration(labelText: l10n.patternScopeLabel),
      style: theme.textStyles.body(),
      items: [
        DropdownMenuItem(child: Text(l10n.patternOwnerShared)),
        for (final name in agentNames)
          DropdownMenuItem(
            value: name,
            child: Text(l10n.patternOwnerAgent(name)),
          ),
      ],
      onChanged: onChanged,
    );
  }
}
