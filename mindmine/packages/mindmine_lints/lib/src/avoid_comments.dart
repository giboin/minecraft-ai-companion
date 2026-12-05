// Protects against a comment written by habit. A comment tells only why a
// line cannot follow the normal route of the framework (a hack, a
// workaround). A comment that is a decision carries an ignore of this rule
// on the line before it. A directive (`ignore`, `dart format`, `coverage`),
// an empty `//` that keeps a row of a matrix on its line, and a generated
// file are not reported.
//
// Problem:
//   // The shadow of the button.
//   final shadow = BoxShadow(blurRadius: 4);
//
// Fix:
//   final shadow = BoxShadow(blurRadius: 4);
//
// Fix, for a hack:
//   // ignore: mindmine_lints/avoid_comments, a workaround
//   // Impeller clips a backdrop filter to the bounds of a superellipse, not
//   // to its shape: the glass takes a round rect.
//   child: ClipRRect(borderRadius: capsuleBorderRadius, child: child),

import 'package:analyzer/analysis_rule/analysis_rule.dart';
import 'package:analyzer/analysis_rule/rule_context.dart';
import 'package:analyzer/analysis_rule/rule_visitor_registry.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/token.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:analyzer/error/error.dart';
import 'package:analyzer/source/line_info.dart';

const _directives = ['ignore:', 'ignore_for_file:', 'dart format', 'coverage:'];
const _generatedHeader = 'GENERATED CODE';
final _commentText = RegExp(r'^/[/*]+\s*(.*)', dotAll: true);

class AvoidComments extends AnalysisRule {
  AvoidComments()
    : super(name: code.lowerCaseName, description: code.problemMessage);

  static const code = LintCode(
    'avoid_comments',
    'A comment tells only why a line cannot follow the normal route.',
    correctionMessage:
        'Remove the comment, or put "// ignore: '
        'mindmine_lints/avoid_comments, a workaround" before a comment '
        'that explains a hack.',
  );

  @override
  DiagnosticCode get diagnosticCode => code;

  @override
  void registerNodeProcessors(
    RuleVisitorRegistry registry,
    RuleContext context,
  ) {
    registry.addCompilationUnit(this, _Visitor(this));
  }
}

class _Visitor extends SimpleAstVisitor<void> {
  const _Visitor(this.rule);

  final AnalysisRule rule;

  @override
  void visitCompilationUnit(CompilationUnit node) {
    final comments = _commentsOf(node).where(_isNotDirective).toList();
    if (comments.any((comment) => comment.lexeme.contains(_generatedHeader))) {
      return;
    }
    _firstLinesOfBlocks(comments, node.lineInfo).forEach(rule.reportAtToken);
  }
}

// One report for a block of comment lines: an ignore on the line before the
// block then covers the whole block.
Iterable<Token> _firstLinesOfBlocks(
  Iterable<Token> comments,
  LineInfo lineInfo,
) sync* {
  int? previousLine;
  for (final comment in comments) {
    final line = lineInfo.getLocation(comment.offset).lineNumber;
    if (previousLine == null || line != previousLine + 1) yield comment;
    previousLine = line;
  }
}

Iterable<Token> _commentsOf(CompilationUnit unit) sync* {
  Token? token = unit.beginToken;
  while (token != null) {
    Token? comment = token.precedingComments;
    while (comment != null) {
      yield comment;
      comment = comment.next;
    }
    if (token.isEof) return;
    token = token.next;
  }
}

bool _isNotDirective(Token comment) {
  final text = _commentText.firstMatch(comment.lexeme)?.group(1);
  if (text == null || text.isEmpty) return false;

  return !_directives.any(text.startsWith);
}
