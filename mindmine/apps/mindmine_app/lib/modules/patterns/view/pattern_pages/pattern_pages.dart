import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/usecases/entry_of.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/agent_patterns/agent_pattern_table.dart';
import 'package:mindmine/modules/patterns/view/pattern_detail/pattern_detail.dart';
import 'package:mindmine/modules/patterns/view/pattern_list/pattern_list.dart';
import 'package:mindmine/modules/patterns/view/pattern_pages/pattern_save_bar.dart';
import 'package:mindmine/modules/patterns/view/pattern_pages/place_route.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _listKey = ValueKey('list');
const _patternKey = ValueKey('pattern');

typedef _Places = ({PatternIdentity? pattern, String? structure});

class PatternPages extends ConsumerStatefulWidget {
  const PatternPages({
    required this.agentName,
    required this.agentNames,
    super.key,
  });

  final String? agentName;
  final IList<String> agentNames;

  @override
  ConsumerState<PatternPages> createState() => _PatternPagesState();
}

class _PatternPagesState extends ConsumerState<PatternPages> {
  final _heroController = HeroController();
  _Places _places = (pattern: null, structure: null);

  @override
  void dispose() {
    _heroController.dispose();
    super.dispose();
  }

  void _show(_Places places) {
    if (places == _places) return;
    final left = _places.pattern;
    if (left != null && places.pattern != left) {
      ref.read(patternDraftsProvider.notifier).drop(left);
    }
    setState(() => _places = places);
  }

  void _openStructure(PatternIdentity identity, String name) =>
      _show((pattern: identity, structure: name));

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final entries$ = ref.watch(patternsProvider);
    final entries = entries$.value;
    if (entries == null) {
      return Padding(
        padding: theme.edgeInsets.p8,
        child: Center(
          child: entries$.hasError
              ? Text(l10n.patternsLoadError, style: theme.textStyles.body())
              : const CircularProgressIndicator(),
        ),
      );
    }
    final isAnimated = !MediaQuery.disableAnimationsOf(context);
    final agentName = widget.agentName;
    final pattern = _places.pattern;
    final structure = _places.structure;
    final entry = pattern == null ? null : entryOf(entries, pattern);
    final list = SingleChildScrollView(
      child: agentName != null
          ? AgentPatternTable(
              agentName: agentName,
              agentNames: widget.agentNames,
              entries: entries,
              onOpened: (opened) =>
                  _show((pattern: opened.identity, structure: null)),
            )
          : PatternList(
              agentNames: widget.agentNames,
              entries: entries,
              onOpened: (opened) =>
                  _show((pattern: opened.identity, structure: null)),
            ),
    );

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s3,
      children: [
        Expanded(
          child: HeroControllerScope(
            controller: _heroController,
            child: Navigator(
              pages: [
                PlacePage(
                  key: _listKey,
                  isFadingIn: true,
                  isAnimated: isAnimated,
                  child: list,
                ),
                if (pattern != null)
                  PlacePage(
                    key: _patternKey,
                    isFadingIn: true,
                    isAnimated: isAnimated,
                    child: PatternDetail(
                      identity: pattern,
                      entries: entries,
                      agentNames: widget.agentNames,
                      onClosed: () => _show((pattern: null, structure: null)),
                      onStructureOpened: (name) =>
                          _openStructure(pattern, name),
                    ),
                  ),
                if (pattern != null && structure != null)
                  PlacePage(
                    key: ValueKey('structure $structure'),
                    isFadingIn: false,
                    isAnimated: isAnimated,
                    child: StructureEditor(
                      identity: pattern,
                      name: structure,
                      onClosed: () =>
                          _show((pattern: pattern, structure: null)),
                    ),
                  ),
              ],
              onDidRemovePage: (page) => _show(switch (page.key) {
                _listKey || _patternKey => (pattern: null, structure: null),
                _ => (pattern: pattern, structure: null),
              }),
            ),
          ),
        ),
        if (entry != null)
          PatternSaveBar(
            entry: entry,
            entries: entries,
            agentNames: widget.agentNames,
            onSaved: (saved) => setState(
              () => _places = (pattern: saved, structure: structure),
            ),
          ),
      ],
    );
  }
}
