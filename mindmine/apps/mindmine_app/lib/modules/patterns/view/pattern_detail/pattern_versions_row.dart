import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/usecases/pattern_versions.dart';
import 'package:mindmine/modules/patterns/view/pattern_owner_label.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _cardWidth = 240.0;

class PatternVersionsRow extends StatelessWidget {
  const PatternVersionsRow({
    required this.entry,
    required this.entries,
    required this.agentNames,
    super.key,
  });

  final PatternEntry entry;
  final IList<PatternEntry> entries;
  final IList<String> agentNames;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final versions = versionsOf(entries, entry.name);

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s2_5,
      children: [
        Text(l10n.patternVersionsTitle, style: theme.textStyles.subtitle()),
        Wrap(
          spacing: theme.spacing.s3,
          runSpacing: theme.spacing.s3,
          children: [
            for (final version in versions)
              SizedBox(
                width: MediaQuery.textScalerOf(context).scale(_cardWidth),
                child: Semantics(
                  selected: version == entry,
                  child: GlassPanel(
                    isTinted: version == entry,
                    child: Column(
                      crossAxisAlignment: .start,
                      spacing: theme.spacing.s1_5,
                      children: [
                        Text(
                          version.ownerLabel(l10n),
                          style: theme.textStyles.label(),
                        ),
                        Text(
                          _usersText(
                            l10n.patternUsedByNobody,
                            usersOf(
                              version,
                              entries: entries,
                              agentNames: agentNames,
                            ),
                            l10n.patternUsedBy,
                          ),
                          style: theme.textStyles.hint(
                            color: theme.colors.mutedForeground,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
          ],
        ),
      ],
    );
  }
}

String _usersText(
  String nobody,
  IList<String> users,
  String Function(String names) usedBy,
) => users.isEmpty ? nobody : usedBy(users.join(', '));
