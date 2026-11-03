"use client";

import type { ReactNode } from "react";
import { AlertCircle, Bell, ChevronDown, Info, Plus } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const SWATCHES = [
  ["Primary", "bg-primary", "#132D30"],
  ["Secondary", "bg-secondary", "#113337"],
  ["Accent", "bg-accent", "#DAF5F6"],
  ["Background", "bg-background", "#F5F8F7"],
  ["Dark", "bg-[var(--brand-dark)]", "#0D2224"],
  ["Text", "bg-foreground", "#172D2F"],
  ["Muted text", "bg-muted-foreground", "#647779"],
  ["Destructive", "bg-destructive", "#B42318"],
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card data-testid={`gallery-${title}`}>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export function ComponentGallery() {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="lg:col-span-2">
        <Section title="Colours">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {SWATCHES.map(([name, swatch, hex]) => (
              <div key={name}>
                <div className={`h-14 rounded-md border ${swatch}`} />
                <p className="mt-1 text-sm font-medium">{name}</p>
                <p className="font-mono text-xs text-muted-foreground">{hex}</p>
              </div>
            ))}
          </div>
        </Section>
      </div>

      <Section title="Buttons">
        <div className="flex flex-wrap gap-2">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Destructive</Button>
          <Button variant="link">Link</Button>
          <Button disabled>Disabled</Button>
          <Button size="sm"><Plus /> Small</Button>
          <Button size="icon" aria-label="Example icon button"><Bell /></Button>
        </div>
      </Section>

      <Section title="Badges and avatars">
        <div className="flex flex-wrap items-center gap-2">
          <Badge>Default</Badge>
          <Badge variant="secondary">Secondary</Badge>
          <Badge variant="outline">Outline</Badge>
          <Badge variant="destructive">Destructive</Badge>
          <Avatar><AvatarFallback className="bg-primary text-primary-foreground">NL</AvatarFallback></Avatar>
          <Avatar><AvatarFallback className="bg-accent text-accent-foreground">AB</AvatarFallback></Avatar>
        </div>
      </Section>

      <Section title="Form fields">
        <div className="space-y-3">
          <div className="space-y-1.5"><Label htmlFor="gallery-input">Text input</Label><Input id="gallery-input" placeholder="Type here" /></div>
          <div className="space-y-1.5"><Label htmlFor="gallery-textarea">Text area</Label><Textarea id="gallery-textarea" placeholder="Longer text" /></div>
          <div className="space-y-1.5">
            <Label>Select</Label>
            <Select>
              <SelectTrigger className="w-full" aria-label="Example select"><SelectValue placeholder="Choose an option" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="one">Option one</SelectItem>
                <SelectItem value="two">Option two</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap gap-6">
            <Label className="gap-2"><Checkbox defaultChecked /> Checkbox</Label>
            <Label className="gap-2"><Switch defaultChecked /> Switch</Label>
          </div>
        </div>
      </Section>

      <Section title="Overlays">
        <div className="flex flex-wrap gap-2">
          <Dialog>
            <DialogTrigger asChild><Button variant="outline">Dialog</Button></DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Example dialog</DialogTitle>
                <DialogDescription>Used for confirmations and focused forms.</DialogDescription>
              </DialogHeader>
              <DialogFooter><Button>Understood</Button></DialogFooter>
            </DialogContent>
          </Dialog>
          <Sheet>
            <SheetTrigger asChild><Button variant="outline">Sheet</Button></SheetTrigger>
            <SheetContent>
              <SheetHeader>
                <SheetTitle>Example sheet</SheetTitle>
                <SheetDescription>Slides in from the side for detail views.</SheetDescription>
              </SheetHeader>
            </SheetContent>
          </Sheet>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="outline">Menu <ChevronDown /></Button></DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuLabel>Example menu</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem>First action</DropdownMenuItem>
              <DropdownMenuItem>Second action</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Popover>
            <PopoverTrigger asChild><Button variant="outline">Popover</Button></PopoverTrigger>
            <PopoverContent>Extra detail shown on demand.</PopoverContent>
          </Popover>
          <Tooltip>
            <TooltipTrigger asChild><Button variant="outline">Tooltip</Button></TooltipTrigger>
            <TooltipContent>A short hint</TooltipContent>
          </Tooltip>
        </div>
      </Section>

      <Section title="Alerts">
        <div className="space-y-3">
          <Alert><Info /><AlertTitle>Information</AlertTitle><AlertDescription>A neutral message.</AlertDescription></Alert>
          <Alert variant="destructive"><AlertCircle /><AlertTitle>Something went wrong</AlertTitle><AlertDescription>A problem that needs attention.</AlertDescription></Alert>
        </div>
      </Section>

      <Section title="Tabs">
        <Tabs defaultValue="first">
          <TabsList>
            <TabsTrigger value="first">First</TabsTrigger>
            <TabsTrigger value="second">Second</TabsTrigger>
          </TabsList>
          <TabsContent value="first" className="pt-2 text-sm">Content of the first tab.</TabsContent>
          <TabsContent value="second" className="pt-2 text-sm">Content of the second tab.</TabsContent>
        </Tabs>
      </Section>

      <Section title="Loading and progress">
        <div className="space-y-3">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
          <Separator />
          <Progress value={60} aria-label="Example progress" />
        </div>
      </Section>

      <Section title="Card">
        <Card>
          <CardHeader>
            <CardTitle>Card title</CardTitle>
            <CardDescription>Supporting description.</CardDescription>
          </CardHeader>
          <CardContent className="text-sm">Card content.</CardContent>
          <CardFooter><Button size="sm">Action</Button></CardFooter>
        </Card>
      </Section>

      <div className="lg:col-span-2">
        <Section title="Table">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow><TableHead>Name</TableHead><TableHead>Status</TableHead><TableHead>Owner</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                <TableRow><TableCell>Example row one</TableCell><TableCell><Badge>Active</Badge></TableCell><TableCell>Example owner</TableCell></TableRow>
                <TableRow><TableCell>Example row two</TableCell><TableCell><Badge variant="outline">Draft</Badge></TableCell><TableCell>Example owner</TableCell></TableRow>
              </TableBody>
            </Table>
          </div>
        </Section>
      </div>
    </div>
  );
}
