import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_links.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/menu_toggle.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class ParameterLinkButton extends StatelessWidget {
  const ParameterLinkButton({
    required this.field,
    required this.parameters,
    required this.onLinked,
    super.key,
  });

  final String field;
  final IList<String> parameters;
  final ValueChanged<String> onLinked;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return MenuAnchor(
      menuChildren: [
        for (final parameter in parameters)
          MenuItemButton(
            onPressed: () => onLinked(parameter),
            child: Text(
              parameterLink(parameter),
              style: theme.textStyles.data(),
            ),
          ),
      ],
      builder: (context, menu, _) => IconButton(
        tooltip: l10n.stepLink(field),
        onPressed: parameters.isEmpty ? null : menu.toggle,
        icon: const Icon(Icons.link),
      ),
    );
  }
}
