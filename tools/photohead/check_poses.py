"""Render a built character in its clips, for checking sleeves/shoulders/neck in raised-arm poses (EEVEE).
Usage: Blender -b --factory-startup --python check_poses.py -- model.glb outdir Clip1,Clip2 [fractions e.g. 0.25,0.6] [views front,f34,side,back34] [full]"""
import bpy, sys, math, os
from mathutils import Vector
argv = sys.argv[sys.argv.index('--') + 1:]
glb, outdir = argv[0], argv[1]
os.makedirs(outdir, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=glb)
arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
if arm.animation_data is None: arm.animation_data_create()
for t in list(arm.animation_data.nla_tracks): arm.animation_data.nla_tracks.remove(t)
sc = bpy.context.scene
sc.render.engine = 'BLENDER_EEVEE'
sc.eevee.taa_render_samples = 16
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); sun.data.energy = 3.5; sun.rotation_euler = (0.9, 0.2, 2.6); sc.collection.objects.link(sun)
sc.display.shading.light = 'STUDIO'; sc.display.shading.color_type = 'TEXTURE'; sc.display.shading.show_cavity = True
sc.display.shading.show_shadows = False
sc.render.resolution_x, sc.render.resolution_y = 360, 480
sc.render.film_transparent = False
sc.world = bpy.data.worlds.new('w'); sc.world.use_nodes = True; sc.world.node_tree.nodes['Background'].inputs[0].default_value = (0.35, 0.37, 0.42, 1); sc.world.node_tree.nodes['Background'].inputs[1].default_value = 0.9
cam_d = bpy.data.cameras.new('c'); cam_d.lens = 50
cam = bpy.data.objects.new('cam', cam_d); sc.collection.objects.link(cam); sc.camera = cam
def look(pos, tgt):
    cam.location = pos
    d = Vector(tgt) - Vector(pos)
    cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
clips = argv[2].split(',')
FR = [float(x) for x in argv[3].split(',')] if len(argv) > 3 else [0.25, 0.6]
VW = argv[4].split(',') if len(argv) > 4 else None
views0 = {'front': ((0, 2.4, 1.45), (0, 0, 1.4)), 'f34': ((1.7, 1.7, 1.5), (0, 0, 1.4)), 'side': ((-2.4, 0, 1.45), (0, 0, 1.4)), 'back34': ((-1.6, -1.8, 1.6), (0, 0, 1.4))}
views = views0 if not (len(argv) > 5 and argv[5] == 'full') else {'front': ((0, 3.4, 1.0), (0, 0, 0.9)), 'f34': ((2.4, 2.4, 1.05), (0, 0, 0.9)), 'side': ((-3.4, 0, 1.0), (0, 0, 0.9)), 'back': ((0, -3.4, 1.0), (0, 0, 0.9))}
names = [a.name for a in bpy.data.actions]
print('ACTIONS', names)
for c in clips:
    act = next((a for a in bpy.data.actions if a.name == c or a.name.startswith(c)), None)
    if not act: print('missing', c); continue
    arm.animation_data.action = act
    if hasattr(arm.animation_data, 'action_slot') and act.slots:
        arm.animation_data.action_slot = act.slots[0]
    f0, f1 = act.frame_range
    for k, fr in enumerate([f0 + (f1 - f0) * x for x in FR]):
        sc.frame_set(int(round(fr)))
        for vn, (p, t) in views.items():
            if VW and vn not in VW: continue
            look(p, t)
            sc.render.filepath = f'{outdir}/{c}_{k}_{vn}.png'
            bpy.ops.render.render(write_still=True)
