import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/usecases/pattern_versions.dart';
import 'package:mindmine/modules/patterns/view/import_dialog/import_schematic_button.dart';
import 'package:mindmine/modules/patterns/view/pattern_list/pattern_list_tile.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _noSearch = '';

const _searchWidth = 260.0;

class PatternList extends StatefulWidget {
  const PatternList({
    required this.agentNames,
    required this.entries,
    required this.onOpened,
    super.key,
  });

  final IList<String> agentNames;
  final IList<PatternEntry> entries;
  final ValueChanged<PatternEntry> onOpened;

  @override
  State<PatternList> createState() => _PatternListState();
}

class _PatternListState extends State<PatternList> {
  String _search = _noSearch;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final found = widget.entries
        .where((entry) => entry.name.contains(_search.trim().toLowerCase()))
        .toIList();
    final sections = [
      (l10n.patternsSectionPlayer, playerPatterns(found)),
      (l10n.patternsSectionDefaults, patternsOwnedBy(found, .defaults)),
      (l10n.patternsSectionLibrary, patternsOwnedBy(found, .library)),
    ].where((section) => section.$2.isNotEmpty);

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s5,
      children: [
        Wrap(
          spacing: theme.spacing.s4,
          runSpacing: theme.spacing.s3,
          crossAxisAlignment: .center,
          alignment: .spaceBetween,
          children: [
            Text(l10n.patternsTitle, style: theme.textStyles.headline()),
            Wrap(
              spacing: theme.spacing.s3,
              runSpacing: theme.spacing.s2,
              crossAxisAlignment: .center,
              children: [
                SizedBox(
                  width: MediaQuery.textScalerOf(context).scale(_searchWidth),
                  child: TextField(
                    onChanged: (search) => setState(() => _search = search),
                    decoration: InputDecoration(
                      hintText: l10n.patternsSearch,
                      prefixIcon: const Icon(Icons.search),
                    ),
                  ),
                ),
                ImportSchematicButton(
                  agentName: null,
                  agentNames: widget.agentNames,
                  entries: widget.entries,
                ),
              ],
            ),
          ],
        ),
        for (final (title, sectionEntries) in sections)
          Column(
            crossAxisAlignment: .stretch,
            spacing: theme.spacing.s2_5,
            children: [
              Text(title, style: theme.textStyles.subtitle()),
              GlassPanel(
                padding: .zero,
                child: Column(
                  children: [
                    for (final entry in sectionEntries)
                      PatternListTile(
                        entry: entry,
                        entries: widget.entries,
                        onOpened: () => widget.onOpened(entry),
                      ),
                  ],
                ),
              ),
            ],
          ),
      ],
    );
  }
}
