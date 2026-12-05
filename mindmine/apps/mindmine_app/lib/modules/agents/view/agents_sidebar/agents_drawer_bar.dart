import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _logoSize = 28.0;

class AgentsDrawerBar extends StatelessWidget {
  const AgentsDrawerBar({super.key});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return Row(
      spacing: theme.spacing.s2,
      children: [
        IconButton(
          tooltip: MaterialLocalizations.of(context).openAppDrawerTooltip,
          onPressed: Scaffold.of(context).openDrawer,
          icon: const Icon(Icons.menu),
        ),
        const AppLogo(size: _logoSize),
        Flexible(
          child: Text(
            l10n.homeTitle,
            style: theme.textStyles.label(),
            maxLines: 1,
            overflow: .ellipsis,
          ),
        ),
      ],
    );
  }
}
