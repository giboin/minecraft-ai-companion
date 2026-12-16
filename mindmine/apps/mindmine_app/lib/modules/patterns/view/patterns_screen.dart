import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/modules/patterns/view/pattern_pages/pattern_pages.dart';
import 'package:mindmine/shared/view/title_bar_inset.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class PatternsScreen extends StatelessWidget {
  const PatternsScreen({
    required this.agentNames,
    required this.leading,
    super.key,
  });

  final IList<String> agentNames;
  final Widget? leading;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return TitleBarInset(
      child: Padding(
        padding: .symmetric(
          horizontal: theme.spacing.s6,
          vertical: theme.spacing.s4,
        ),
        child: Column(
          crossAxisAlignment: .stretch,
          spacing: theme.spacing.s4,
          children: [
            ?leading,
            Expanded(
              child: PatternPages(agentName: null, agentNames: agentNames),
            ),
          ],
        ),
      ),
    );
  }
}
