import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/name_option.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_names.dart';
import 'package:mindmine/modules/patterns/domain/usecases/name_groups.dart';
import 'package:mindmine/modules/patterns/domain/usecases/name_picker_rows.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/name_picker/name_group_title.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/name_picker/name_keep_row.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/name_picker/name_option_row.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _panelWidth = 420.0;
const _panelHeight = 440.0;
const _rowHeight = 48.0;

class NamePickerPanel extends StatefulWidget {
  const NamePickerPanel({
    required this.names,
    required this.kind,
    required this.parameters,
    required this.agentName,
    required this.value,
    required this.onPicked,
    super.key,
  });

  final PatternNames names;
  final NameKind kind;
  final IList<ParameterNameOption> parameters;
  final String? agentName;
  final String value;
  final ValueChanged<String> onPicked;

  @override
  State<NamePickerPanel> createState() => _NamePickerPanelState();
}

class _NamePickerPanelState extends State<NamePickerPanel> {
  final _search = TextEditingController();
  final _searchFocus = FocusNode();
  final _scroll = ScrollController();
  int _highlighted = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback(
      (_) => _searchFocus.requestFocus(),
    );
  }

  @override
  void dispose() {
    _search.dispose();
    _searchFocus.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _move(IList<NamePickerRow> rows, int offset, double rowExtent) {
    final picks = pickIndexes(rows);
    if (picks.isEmpty) return;
    final position = (picks.indexOf(_highlighted) + offset).clamp(
      0,
      picks.length - 1,
    );
    setState(() => _highlighted = picks.getOrNull(position) ?? _highlighted);
    final top = _highlighted * rowExtent;
    final viewport = _scroll.position.viewportDimension;
    if (top < _scroll.offset) _scroll.jumpTo(top);
    if (top + rowExtent > _scroll.offset + viewport) {
      _scroll.jumpTo(top + rowExtent - viewport);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final textScaler = MediaQuery.textScalerOf(context);
    final rowExtent = textScaler.scale(_rowHeight);
    final query = _search.text;
    final rows = namePickerRows(
      groups: nameGroups(
        names: widget.names,
        kind: widget.kind,
        parameters: widget.parameters,
        query: query,
      ),
      query: query,
    );
    final picks = pickIndexes(rows);
    final highlighted = picks.contains(_highlighted)
        ? _highlighted
        : picks.firstOrNull;

    void pickAt(int? index) {
      if (rows.getOrNull(index ?? -1) case final row?) {
        widget.onPicked(pickedName(row) ?? widget.value);
      }
    }

    return SizedBox(
      width: textScaler.scale(_panelWidth),
      height: _panelHeight,
      child: Column(
        crossAxisAlignment: .stretch,
        children: [
          Padding(
            padding: theme.edgeInsets.p2,
            child: CallbackShortcuts(
              bindings: {
                const SingleActivator(.arrowDown): () =>
                    _move(rows, 1, rowExtent),
                const SingleActivator(.arrowUp): () =>
                    _move(rows, -1, rowExtent),
              },
              child: TextField(
                controller: _search,
                focusNode: _searchFocus,
                decoration: InputDecoration(
                  hintText: l10n.nameSearchHint,
                  prefixIcon: const Icon(Icons.search),
                ),
                onChanged: (_) => setState(() => _highlighted = 0),
                onSubmitted: (_) => pickAt(highlighted),
              ),
            ),
          ),
          Expanded(
            child: ListView.builder(
              controller: _scroll,
              itemExtent: rowExtent,
              itemCount: rows.length,
              itemBuilder: (context, index) => switch (rows[index]) {
                NamePickerTitle(:final kind) => NameGroupTitle(kind: kind),
                NamePickerOption(:final option) => NameOptionRow(
                  option: option,
                  agentName: widget.agentName,
                  isHighlighted: index == highlighted,
                  isChosen: option.name == widget.value,
                  onPicked: () => widget.onPicked(option.name),
                ),
                NamePickerKeep(:final name) => NameKeepRow(
                  name: name,
                  isHighlighted: index == highlighted,
                  onPicked: () => widget.onPicked(name),
                ),
              },
            ),
          ),
          Padding(
            padding: theme.edgeInsets.p2,
            child: Text(l10n.nameKeysHint, style: theme.textStyles.caption()),
          ),
        ],
      ),
    );
  }
}
