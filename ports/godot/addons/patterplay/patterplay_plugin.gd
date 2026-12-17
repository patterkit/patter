@tool
extends EditorPlugin

# The runtime is plain GDScript, usable with or without this plugin. The plugin adds the editor half: a
# .patterc imports as a PatterBundleResource, and selecting one shows the bundle inspector.
#
# The export plugin isn't optional. Importing makes Godot ship the imported product and drop the source, so
# FileAccess.get_file_as_string("res://game.patterc"), how a project loads a bundle, would read nothing in an
# exported build. The export plugin puts the raw bundle back at its own path and ships a small stand-in
# resource that reads it, so load() still gives a PatterBundleResource. ports/godot/test/export_check.sh
# exports a project and runs the pack to check it.

const BundleImportPlugin := preload("res://addons/patterplay/editor/patter_bundle_import_plugin.gd")
const BundleInspectorPlugin := preload("res://addons/patterplay/editor/patter_bundle_inspector_plugin.gd")
const BundleExportPlugin := preload("res://addons/patterplay/editor/patter_bundle_export_plugin.gd")

var _import_plugin: EditorImportPlugin
var _inspector_plugin: EditorInspectorPlugin
var _export_plugin: EditorExportPlugin


func _enter_tree() -> void:
	# Export plugin FIRST: it is what keeps a build readable, and registering it before the importer
	# means no window in which bundles are imported without it.
	_export_plugin = BundleExportPlugin.new()
	add_export_plugin(_export_plugin)
	_import_plugin = BundleImportPlugin.new()
	add_import_plugin(_import_plugin)
	_inspector_plugin = BundleInspectorPlugin.new()
	add_inspector_plugin(_inspector_plugin)


func _exit_tree() -> void:
	if _inspector_plugin != null:
		remove_inspector_plugin(_inspector_plugin)
		_inspector_plugin = null
	if _import_plugin != null:
		remove_import_plugin(_import_plugin)
		_import_plugin = null
	# Removed LAST, mirroring the registration order: nothing should be importable without the export
	# plugin that keeps builds readable.
	if _export_plugin != null:
		remove_export_plugin(_export_plugin)
		_export_plugin = null
