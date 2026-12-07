package domain

import "fmt"

type OpKind string
const (OpAddAsset OpKind="asset.add";OpAddClip OpKind="clip.add";OpAddOverlay OpKind="overlay.add";OpRemoveOverlay OpKind="overlay.remove")
type Op struct { Kind OpKind `json:"kind"`; Asset *Asset `json:"asset,omitempty"`; Clip *Clip `json:"clip,omitempty"`; Overlay *Overlay `json:"overlay,omitempty"`; ID string `json:"id,omitempty"` }

// Apply never mutates its input; for now it is a proof of the reducer contract.
// It intentionally does not implement word-cut/reanchor yet: see the corresponding ADR/spike.
func Apply(in State, op Op) (State,error) {
 if in.SchemaVersion!=SchemaVersion {return in,fmt.Errorf("%w: schema",ErrInvalid)}
 s:=in.Clone()
 switch op.Kind {
 case OpAddAsset:
  if op.Asset==nil || op.Asset.ID=="" || op.Asset.DurationUS<=0 {return in,fmt.Errorf("%w: asset",ErrInvalid)}
  if _,ok:=s.Assets[op.Asset.ID];ok {return in,fmt.Errorf("%w: duplicate asset",ErrInvalid)}
  s.Assets[op.Asset.ID]=*op.Asset
 case OpAddClip:
  if op.Clip==nil || op.Clip.ID=="" || !op.Clip.Source.Valid(){return in,fmt.Errorf("%w: clip",ErrInvalid)}
  a,ok:=s.Assets[op.Clip.AssetID];if !ok || op.Clip.Source.End>a.DurationUS{return in,fmt.Errorf("%w: asset reference",ErrInvalid)}
  for _,c:=range s.Clips{if c.ID==op.Clip.ID{return in,fmt.Errorf("%w: duplicate clip",ErrInvalid)}}
  s.Clips=append(s.Clips,*op.Clip)
 case OpAddOverlay:
  if op.Overlay==nil || op.Overlay.ID=="" || op.Overlay.TemplateID=="" || op.Overlay.Lane=="" || op.Overlay.StartUS<0 || op.Overlay.DurationUS<=0 {return in,fmt.Errorf("%w: overlay",ErrInvalid)}
  a:=*op.Overlay; r:=Range{a.StartUS,a.StartUS+a.DurationUS};if !r.Valid() || r.End<a.StartUS {return in,fmt.Errorf("%w: overflow",ErrInvalid)}
  for _,v:=range s.Overlays {if v.ID==a.ID || (v.Lane==a.Lane && r.Overlaps(Range{v.StartUS,v.StartUS+v.DurationUS})) {return in,fmt.Errorf("%w: duplicate/overlap",ErrInvalid)}}
  s.Overlays=append(s.Overlays,a)
 case OpRemoveOverlay:
  i:=-1;for j,x:=range s.Overlays{if x.ID==op.ID{i=j;break}}
  if i<0{return in,fmt.Errorf("%w: missing overlay",ErrInvalid)}
  s.Overlays=append(s.Overlays[:i],s.Overlays[i+1:]...)
 default: return in,fmt.Errorf("%w: unknown kind",ErrInvalid)
 }
 return s,nil
}
