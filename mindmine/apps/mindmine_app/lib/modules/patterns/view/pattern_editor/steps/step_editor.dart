import 'dart:math';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/detail/step_detail.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/step_list.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _listFlex = 2;
const _detailFlex = 3;

class StepEditor extends StatefulWidget {
  const StepEditor({
    required this.document,
    required this.shapes,
    required this.problems,
    required this.agentName,
    required this.onChanged,
    super.key,
  });

  final PatternDocument document;
  final IList<StepShape> shapes;
  final IList<PatternProblem> problems;
  final String? agentName;
  final ValueChanged<IList<StepDocument>> onChanged;

  @override
  State<StepEditor> createState() => _StepEditorState();
}

class _StepEditorState extends State<StepEditor> {
  var _selected = 0;
  final _moveFocus = (up: FocusNode(), down: FocusNode());

  @override
  void dispose() {
    _moveFocus.up.dispose();
    _moveFocus.down.dispose();
    super.dispose();
  }

  void _move(IList<StepDocument> steps, int selected, int offset) {
    _change(_moved(steps, selected, offset), selected: selected + offset);
    final focus = offset < 0 ? _moveFocus.up : _moveFocus.down;
    WidgetsBinding.instance.addPostFrameCallback((_) => focus.requestFocus());
  }

  void _change(IList<StepDocument> steps, {required int selected}) {
    setState(() => _selected = selected);
    widget.onChanged(steps);
  }

  IList<StepDocument> _moved(
    IList<StepDocument> steps,
    int selected,
    int offset,
  ) {
    final step = steps.getOrNull(selected);

    return step == null
        ? steps
        : steps.removeAt(selected).insert(selected + offset, step);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final steps = stepsOf(widget.document);
    final selected = steps.isEmpty ? 0 : _selected.clamp(0, steps.length - 1);
    final step = steps.getOrNull(selected);
    final firstShape = widget.shapes.firstOrNull;

    return Row(
      crossAxisAlignment: .start,
      spacing: theme.spacing.s6,
      children: [
        Expanded(
          flex: _listFlex,
          child: StepList(
            steps: steps,
            problems: widget.problems,
            selected: selected,
            onSelected: (index) => setState(() => _selected = index),
            onAdded: firstShape == null
                ? null
                : () => _change(
                    steps.add(newStep(firstShape)),
                    selected: steps.length,
                  ),
          ),
        ),
        Expanded(
          flex: _detailFlex,
          child: step == null
              ? const SizedBox.shrink()
              : StepDetail(
                  key: ValueKey(selected),
                  index: selected,
                  step: step,
                  document: widget.document,
                  shapes: widget.shapes,
                  problems: widget.problems,
                  agentName: widget.agentName,
                  onChanged: (changed) =>
                      widget.onChanged(steps.replace(selected, changed)),
                  onRemoved: () => _change(
                    steps.removeAt(selected),
                    selected: max(0, selected - 1),
                  ),
                  moveFocus: _moveFocus,
                  onMovedUp: selected == 0
                      ? null
                      : () => _move(steps, selected, -1),
                  onMovedDown: selected == steps.length - 1
                      ? null
                      : () => _move(steps, selected, 1),
                ),
        ),
      ],
    );
  }
}
